import Router from "@koa/router";
import Koa from "koa";
import { toNumber, toText } from "mcsmanager-common";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import {
  buyOrRenewInstance,
  parseUserName,
  RequestAction
} from "../service/exchange_service";
import { logger } from "../service/log";
import redeemPlanService, { planToInstanceConfig, generateInstanceNickname, isolateRedeemDockerWorkspace } from "../service/redeem_plan_service";
import RedeemPlan, { planDurationToHours, planSupplyDurationHours } from "../entity/redeem_plan";
import redeemService from "../service/redeem_service";
import { getUserUuid } from "../service/passport_service";
import { execWithMutexId } from "../utils/sync";
import userSystem from "../service/user_service";

const router = new Router({ prefix: "/redeem" });
// Mutating redeem storage must share one lock so a batch deletion cannot race
// a redemption that has already validated its code.
const REDEEM_MUTATION_LOCK = "redeem-storage";
// Admin storage mutations only touch local storage, so they must never queue behind a
// long-running redemption that is waiting on a daemon or an external platform.
const REDEEM_ADMIN_LOCK_WAIT_MS = 20_000;
// A redemption talks to a node and possibly an external platform; keep the lock hold
// bounded so one stuck operation cannot freeze every other redeem request.
const REDEEM_USE_LOCK_WAIT_MS = 45_000;

const withAdminLock = <T>(fn: () => Promise<T>) =>
  execWithMutexId(REDEEM_MUTATION_LOCK, fn, REDEEM_ADMIN_LOCK_WAIT_MS);
const withRedeemLock = <T>(fn: () => Promise<T>) =>
  execWithMutexId(REDEEM_MUTATION_LOCK, fn, REDEEM_USE_LOCK_WAIT_MS);

function normalizePlanNetworkMode(value: unknown): string {
  const networkMode = (toText(value) || "bridge").trim();
  if (networkMode.length > 128 || /[\u0000-\u001f\u007f]/.test(networkMode)) {
    throw new Error("Invalid Docker network mode");
  }
  return networkMode || "bridge";
}

function normalizePlanExtraVolumes(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("Extra mounts must be a list");
  if (value.length > 20) throw new Error("A plan can have at most 20 extra mounts");
  return value.map((entry) => {
    const line = toText(entry)?.trim() ?? "";
    const paths = line.split("|").map((part) => part.trim());
    if (paths.length !== 2 || !paths[0] || !paths[1]) {
      throw new Error("Each extra mount must use HOST_PATH|CONTAINER_PATH");
    }
    return `${paths[0]}|${paths[1]}`;
  });
}

function formatDuration(hours: number): string {
  if (hours >= 876000) return "永久";
  if (hours % 8760 === 0) return `${hours / 8760}年`;
  if (hours % 720 === 0) return `${hours / 720}个月`;
  if (hours % 24 === 0) return `${hours / 24}天`;
  return `${hours}小时`;
}

/** Validate the optional supply-API duration override saved on a plan. */
function normalizeSupplyDuration(unit: unknown, value: unknown) {
  const rawUnit = toText(unit) ?? "";
  if (!rawUnit) return { supplyDurationUnit: "", supplyDurationValue: 0 };
  const allowed = ["hour", "day", "month", "year", "permanent"];
  if (!allowed.includes(rawUnit)) throw new Error("Invalid supply duration unit");
  if (rawUnit === "permanent") return { supplyDurationUnit: rawUnit, supplyDurationValue: 1 };
  const numeric = toNumber(value) ?? 0;
  if (!Number.isSafeInteger(numeric) || numeric < 1 || numeric > 100000) {
    throw new Error("Invalid supply duration value");
  }
  return { supplyDurationUnit: rawUnit, supplyDurationValue: numeric };
}

/**
 * Duration for a supplier request: explicit override wins, otherwise the plan default.
 * Returns NaN when the override is malformed so the caller can reject it.
 */
function resolveSupplyHours(
  rawHours: unknown,
  rawDays: unknown,
  plan: RedeemPlan
): number {
  const hasHours = rawHours !== undefined && rawHours !== null && rawHours !== "";
  const hasDays = rawDays !== undefined && rawDays !== null && rawDays !== "";
  if (hasHours && hasDays) return NaN;
  if (hasHours || hasDays) {
    const value = Number(hasHours ? rawHours : rawDays);
    const max = hasHours ? 876000 : 36500;
    if (!Number.isSafeInteger(value) || value < 1 || value > max) return NaN;
    return hasHours ? value : value * 24;
  }
  return planSupplyDurationHours(plan);
}

// Public supplier endpoint: each request creates a fresh batch from the selected plan.
// The consuming card platform expects a bare {"secrets": [...]} document, so this
// route opts out of the panel's global {status, data, time} envelope.
router.get("/supply/:id", async (ctx: Koa.ParameterizedContext) => {
  ctx.state.rawResponse = true;
  ctx.type = "application/json; charset=utf-8";
  ctx.set("Cache-Control", "private, no-store");

  const plan = redeemPlanService.getPlan(ctx.params.id);
  const authorization = ctx.get("authorization");
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/i);
  if (!plan || !match || !redeemPlanService.verifySupplyApiToken(plan, match[1])) {
    ctx.status = 401;
    ctx.body = JSON.stringify({ error: "Unauthorized" });
    return;
  }

  const requestedCount = Number(ctx.query.count);
  if (!Number.isSafeInteger(requestedCount) || requestedCount < 0) {
    ctx.status = 400;
    ctx.body = JSON.stringify({ error: "count must be a non-negative integer" });
    return;
  }
  if (requestedCount === 0) {
    ctx.status = 200;
    ctx.body = JSON.stringify({ secrets: [] });
    return;
  }

  const count = Math.min(requestedCount, 500);
  // Optional per-request duration. The card platform sells several durations from one
  // plan, so the caller may override the plan default. The resulting redeem code (and
  // therefore the instance lifetime) uses this value.
  const hours = resolveSupplyHours(ctx.query.hours, ctx.query.days, plan);
  if (!Number.isFinite(hours) || hours <= 0) {
    ctx.status = 400;
    ctx.body = JSON.stringify({
      error: "Duration is invalid, use hours (1-876000) or days (1-36500)"
    });
    return;
  }

  const config = JSON.stringify({
    config: planToInstanceConfig(plan),
    productId: plan.productId,
    daemonId: plan.daemonId,
    planId: plan.id,
    namePrefix: plan.namePrefix,
    nameSuffixType: plan.nameSuffixType
  });

  const result = await withAdminLock(async () => redeemService.createBatch({
    count,
    hours,
    maxUses: 1,
    config,
    createdBy: "supply-api",
    note: plan.note || "",
    planId: plan.id,
    planName: plan.name || plan.image || plan.id,
    durationLabel: formatDuration(hours),
    singleUserOnly: true
  }));
  // Strip any stray whitespace: the platform treats codes as opaque literals.
  ctx.status = 200;
  ctx.body = JSON.stringify({ secrets: result.codes.map((code) => String(code).trim()) });
  logger.info(
    `[REDEEM] Supplier API issued ${result.codes.length} new code(s) for plan ${plan.id} (${formatDuration(hours)})`
  );
});
// ─── Admin endpoints ────────────────────────────────────────────────

// List redeem codes, optionally scoped to a plan
router.get(
  "/codes",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const page = toNumber(ctx.query.page as string) ?? 1;
    // 分页上限：这里曾是唯一没有夹取 pageSize 的列表接口，
  // 传个超大 pageSize 就能让面板一次性把全部兑换码读进内存（内存放大 / DoS）。
    const pageSize = Math.min(200, Math.max(1, toNumber(ctx.query.pageSize as string) ?? 20));
    const planId = toText(ctx.query.planId)?.trim();
    ctx.body = await redeemService.listCodes(page, pageSize, planId);
  }
);

// Create a new redeem code
router.post(
  "/codes",
  permission({ level: ROLE.ADMIN }),
  validator({
    body: {
      hours: Number,
      maxUses: Number,
      config: String
    }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    let hours = toNumber(ctx.request.body.hours) ?? 0;
    const maxUses = toNumber(ctx.request.body.maxUses) ?? 1;
    let config = toText(ctx.request.body.config) ?? "{}";
    let note = toText(ctx.request.body.note) ?? "";
    const singleUserOnly = ctx.request.body.singleUserOnly !== false;
    const createdBy = ctx.session?.userName ?? "admin";
    let planName = "自定义套餐";

    // If planId is provided, inherit from the plan (body values override)
    const planId = toText(ctx.request.body.planId) ?? "";
    if (planId) {
      const plan = redeemPlanService.getPlan(planId);
      if (!plan) throw new Error("Plan not found");
      planName = plan.name || plan.image || plan.id;
      // Use plan duration as hours if not explicitly set
      if (!ctx.request.body.hours) hours = planDurationToHours(plan);
      // Generate config from plan and keep routing metadata with the code.
      const planConfig = planToInstanceConfig(plan);
      let userConfig: any = {};
      try {
        userConfig = JSON.parse(config);
      } catch {
        userConfig = {};
      }
      config = JSON.stringify({
        config: { ...planConfig, ...(userConfig.config ?? userConfig) },
        productId: plan.productId,
        daemonId: plan.daemonId,
        planId: plan.id,
        namePrefix: plan.namePrefix,
        nameSuffixType: plan.nameSuffixType
      });
      if (!ctx.request.body.note && plan.note) note = plan.note;
    }

    if (hours <= 0) throw new Error("hours must be positive");
    if (maxUses < 1) throw new Error("maxUses must be at least 1");

    const result = await redeemService.createBatch({
      count: 1,
      hours,
      maxUses,
      config,
      createdBy,
      note,
      planId,
      planName,
      durationLabel: formatDuration(hours),
      singleUserOnly
    });
    const code = result.codes[0];
    logger.info(`[REDEEM] Admin ${createdBy} created code: ${code} (${hours}h, ${maxUses} uses)`);

    ctx.body = { code, batch: result.batch };
  }
);

// Batch create redeem codes
router.post(
  "/codes/batch",
  permission({ level: ROLE.ADMIN }),
  validator({
    body: {
      count: Number,
      hours: Number,
      maxUses: Number,
      config: String
    }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    const count = toNumber(ctx.request.body.count) ?? 0;
    let hours = toNumber(ctx.request.body.hours) ?? 0;
    const maxUses = toNumber(ctx.request.body.maxUses) ?? 1;
    let config = toText(ctx.request.body.config) ?? "{}";
    let note = toText(ctx.request.body.note) ?? "";
    const singleUserOnly = ctx.request.body.singleUserOnly !== false;
    const createdBy = ctx.session?.userName ?? "admin";
    let planName = "自定义套餐";

    if (count < 1 || count > 500) throw new Error("count must be between 1 and 500");
    if (maxUses < 1) throw new Error("maxUses must be at least 1");

    const planId = toText(ctx.request.body.planId) ?? "";
    if (planId) {
      const plan = redeemPlanService.getPlan(planId);
      if (!plan) throw new Error("Plan not found");
      planName = plan.name || plan.image || plan.id;
      if (!ctx.request.body.hours) hours = planDurationToHours(plan);
      const planConfig = planToInstanceConfig(plan);
      let userConfig: any = {};
      try {
        userConfig = JSON.parse(config);
      } catch {
        userConfig = {};
      }
      config = JSON.stringify({
        config: { ...planConfig, ...(userConfig.config ?? userConfig) },
        productId: plan.productId,
        daemonId: plan.daemonId,
        planId: plan.id,
        namePrefix: plan.namePrefix,
        nameSuffixType: plan.nameSuffixType
      });
      if (!ctx.request.body.note && plan.note) note = plan.note;
    }

    if (hours <= 0) throw new Error("hours must be positive");

    const result = await redeemService.createBatch({
      count,
      hours,
      maxUses,
      config,
      createdBy,
      note,
      planId,
      planName,
      durationLabel: formatDuration(hours),
      singleUserOnly
    });
    const codes = result.codes;
    logger.info(`[REDEEM] Admin ${createdBy} batch created ${codes.length} codes (${hours}h, ${maxUses} uses)`);
    ctx.body = { codes, count: codes.length, batch: result.batch };
  }
);

router.get(
  "/batches",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    ctx.body = await redeemService.listBatches();
  }
);

router.get(
  "/batches/:id/export",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const batchId = toText(ctx.params.id) ?? "";
    const batch = await redeemService.getBatch(batchId);
    if (!batch) throw new Error("Batch not found");
    const codes = await redeemService.getUnusedCodesByBatch(batchId);
    const header = `套餐：${batch.planName}｜时长：${batch.durationLabel}｜数量：${codes.length}`;
    ctx.set("Content-Type", "text/plain; charset=utf-8");
    ctx.set("Content-Disposition", `attachment; filename="redeem_batch_${Date.now()}.txt"`);
    ctx.body = [header, ...codes.map((code) => code.code)].join("\n");
  }
);

router.delete(
  "/batches/:id",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const batchId = toText(ctx.params.id) ?? "";
    ctx.body = await withAdminLock(async () => {
      const result = await redeemService.deleteBatch(batchId);
      logger.info(`[REDEEM] Admin ${ctx.session?.userName ?? "admin"} deleted unused batch ${batchId} (${result.deletedCount} codes)`);
      return result;
    });
  }
);

// Delete one or more redeem codes
router.delete(
  "/codes",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const ids: string[] = ctx.request.body ?? [];
    if (!Array.isArray(ids)) throw new Error("Expected an array of code ids");

    ctx.body = await withAdminLock(async () => {
      for (const id of ids) await redeemService.deleteCode(id);
      return true;
    });
  }
);

// Export unused redeem codes as TXT
router.get(
  "/export",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const planId = toText(ctx.query.planId as string) ?? "";
    const codes = await redeemService.getUnusedCodes(planId);
    let header: string;

    if (planId) {
      const plan = redeemPlanService.getPlan(planId);
      header = `MCSManager 兑换码导出 - 套餐「${plan?.name || planId}」未使用兑换码 (${codes.length}个)`;
    } else {
      header = `MCSManager 兑换码导出 - 全部未使用兑换码 (${codes.length}个)`;
    }

    const body = [header, ...codes.map((c) => c.code)].join("\n");
    ctx.set("Content-Type", "text/plain; charset=utf-8");
    ctx.set("Content-Disposition", `attachment; filename="redeem_codes_${Date.now()}.txt"`);
    ctx.body = body;
  }
);

// ─── Plan management endpoints ────────────────────────────────────────

router.post(
  "/plans/supply-token",
  permission({ level: ROLE.ADMIN }),
  validator({ body: { id: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    const id = toText(ctx.request.body.id) ?? "";
    const result = redeemPlanService.rotateSupplyApiToken(id);
    if (!result) {
      ctx.status = 404;
      ctx.body = { error: "Plan not found" };
      return;
    }
    ctx.body = { token: result.token, plan: redeemPlanService.getClientPlan(result.plan) };
  }
);

router.delete(
  "/plans/supply-token",
  permission({ level: ROLE.ADMIN }),
  validator({ body: { id: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    const id = toText(ctx.request.body.id) ?? "";
    const plan = redeemPlanService.disableSupplyApi(id);
    if (!plan) {
      ctx.status = 404;
      ctx.body = { error: "Plan not found" };
      return;
    }
    ctx.body = redeemPlanService.getClientPlan(plan);
  }
);
// List all plans
router.get(
  "/plans",
  permission({ level: ROLE.USER }),
  async (ctx: Koa.ParameterizedContext) => {
    ctx.body = redeemPlanService.listPlans();
  }
);

// Create a new plan
router.post(
  "/plans",
  permission({ level: ROLE.ADMIN }),
  validator({
    body: {
      image: String
    }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    const createdBy = ctx.session?.userName ?? "admin";
    const image = toText(ctx.request.body.image) ?? "";
    const plan = redeemPlanService.createPlan({
      name: toText(ctx.request.body.name) || image || "Docker Plan",
      durationUnit: toText(ctx.request.body.durationUnit) || "hour",
      durationValue: toNumber(ctx.request.body.durationValue) ?? 24,
      productId: toNumber(ctx.request.body.productId) ?? 1,
      daemonId: toText(ctx.request.body.daemonId) ?? "",
      image,
      memory: toNumber(ctx.request.body.memory) ?? 0,
      cpu: toNumber(ctx.request.body.cpu) ?? 0,
      networkMode: normalizePlanNetworkMode(ctx.request.body.networkMode),
      portsEnabled: !!ctx.request.body.portsEnabled,
      ports: toText(ctx.request.body.ports) ?? "",
      extraVolumes: normalizePlanExtraVolumes(ctx.request.body.extraVolumes),
      envEnabled: !!ctx.request.body.envEnabled,
      env: toText(ctx.request.body.env) ?? "",
      startupCmd: toText(ctx.request.body.startupCmd) ?? "",
      stopCmd: toText(ctx.request.body.stopCmd) ?? "",
      cwd: toText(ctx.request.body.cwd) ?? "",
      maxSpace: toNumber(ctx.request.body.maxSpace) ?? 0,
      ...normalizeSupplyDuration(ctx.request.body.supplyDurationUnit, ctx.request.body.supplyDurationValue),
      namePrefix: toText(ctx.request.body.namePrefix) ?? "",
      nameSuffixType: toText(ctx.request.body.nameSuffixType) || "userhash",
      nameSuffixValue: toText(ctx.request.body.nameSuffixValue) ?? "",
      instanceCount: 0,
      note: toText(ctx.request.body.note) ?? "",
      createdBy
    });
    logger.info(`[REDEEM] Admin ${createdBy} created plan: ${plan.name}`);
    ctx.body = redeemPlanService.getClientPlan(plan);
  }
);

// Update a plan
router.put(
  "/plans",
  permission({ level: ROLE.ADMIN }),
  validator({
    body: {
      id: String
    }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    const id = toText(ctx.request.body.id) ?? "";
    const result = redeemPlanService.updatePlan(id, {
      name: ctx.request.body.name != null ? toText(ctx.request.body.name) ?? undefined : undefined,
      // The current editor omits duration; older API clients can still update it.
      ...(ctx.request.body.durationUnit != null && {
        durationUnit: toText(ctx.request.body.durationUnit) ?? undefined
      }),
      ...(ctx.request.body.durationValue != null && {
        durationValue: toNumber(ctx.request.body.durationValue) ?? undefined
      }),
      ...(ctx.request.body.supplyDurationUnit != null || ctx.request.body.supplyDurationValue != null
        ? normalizeSupplyDuration(ctx.request.body.supplyDurationUnit, ctx.request.body.supplyDurationValue)
        : {}),
      productId: ctx.request.body.productId != null ? toNumber(ctx.request.body.productId) ?? undefined : undefined,
      daemonId: ctx.request.body.daemonId != null ? toText(ctx.request.body.daemonId) ?? undefined : undefined,
      image: ctx.request.body.image != null ? toText(ctx.request.body.image) ?? undefined : undefined,
      memory: ctx.request.body.memory != null ? toNumber(ctx.request.body.memory) ?? undefined : undefined,
      cpu: ctx.request.body.cpu != null ? toNumber(ctx.request.body.cpu) ?? undefined : undefined,
      networkMode: ctx.request.body.networkMode != null
        ? normalizePlanNetworkMode(ctx.request.body.networkMode)
        : undefined,
      portsEnabled: ctx.request.body.portsEnabled != null ? !!ctx.request.body.portsEnabled : undefined,
      ports: ctx.request.body.ports != null ? toText(ctx.request.body.ports) ?? undefined : undefined,
      extraVolumes: ctx.request.body.extraVolumes != null ? normalizePlanExtraVolumes(ctx.request.body.extraVolumes) : undefined,
      envEnabled: ctx.request.body.envEnabled != null ? !!ctx.request.body.envEnabled : undefined,
      env: ctx.request.body.env != null ? toText(ctx.request.body.env) ?? undefined : undefined,
      startupCmd: ctx.request.body.startupCmd != null ? toText(ctx.request.body.startupCmd) ?? undefined : undefined,
      stopCmd: ctx.request.body.stopCmd != null ? toText(ctx.request.body.stopCmd) ?? undefined : undefined,
      cwd: ctx.request.body.cwd != null ? toText(ctx.request.body.cwd) ?? undefined : undefined,
      maxSpace: ctx.request.body.maxSpace != null ? toNumber(ctx.request.body.maxSpace) ?? undefined : undefined,
      namePrefix: ctx.request.body.namePrefix != null ? toText(ctx.request.body.namePrefix) ?? undefined : undefined,
      nameSuffixType: ctx.request.body.nameSuffixType != null ? toText(ctx.request.body.nameSuffixType) ?? undefined : undefined,
      nameSuffixValue: ctx.request.body.nameSuffixValue != null ? toText(ctx.request.body.nameSuffixValue) ?? undefined : undefined,
      note: ctx.request.body.note != null ? toText(ctx.request.body.note) ?? undefined : undefined
    });
    if (!result) throw new Error("Plan not found");
    ctx.body = redeemPlanService.getClientPlan(result);
  }
);

// Delete a plan
router.delete(
  "/plans",
  permission({ level: ROLE.ADMIN }),
  async (ctx: Koa.ParameterizedContext) => {
    const ids: string[] = ctx.request.body ?? [];
    if (!Array.isArray(ids)) throw new Error("Expected an array of plan ids");
    for (const id of ids) {
      redeemPlanService.deletePlan(id);
    }
    ctx.body = true;
  }
);

// ─── User endpoint: redeem a code to buy/renew instance ───────────

router.post(
  "/use",
  permission({ level: ROLE.USER }),
  validator({
    body: {
      code: String
    }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    let productId = toNumber(ctx.request.body.productId) ?? 0;
    let daemonId = toText(ctx.request.body.daemonId) ?? "";
    const code = toText(ctx.request.body.code) ?? "";
    const instanceId = toText(ctx.request.body.instanceId) ?? "";
    const username = ctx.session?.userName ?? "";
    const userKey = getUserUuid(ctx) || username;

    if (!username) throw new Error("Must be logged in to redeem a code");

    const response = await withRedeemLock(async () => {
      // Validate the redeem code first; consume it only after instance operation succeeds.
      const redeemInfo = await redeemService.checkCode(code, userKey);
      if (!redeemInfo) {
        const diag = await redeemService.getCodeDiagnostics(code);
        logger.warn(
          `[REDEEM] Invalid code input by ${username}: normalized=${diag.normalized || "<empty>"}, total=${diag.total}, matched=${diag.matched}, exhausted=${diag.exhausted}, samples=${diag.samples.join(",")}`
        );
        throw new Error(diag.exhausted ? "Redeem code has already been used" : "Invalid or expired redeem code");
      }

      const hours = redeemInfo.hours;
      let payload: Partial<IGlobalInstanceConfig> = {};
      let planId = "";
      let namePrefix = "";
      let nameSuffixType = "";
      try {
        const parsed = JSON.parse(redeemInfo.config);
        payload = parsed.config ?? parsed;
        if (!productId && parsed.productId) productId = Number(parsed.productId);
        if (!daemonId && parsed.daemonId) daemonId = String(parsed.daemonId);
        planId = parsed.planId || "";
        namePrefix = parsed.namePrefix || "";
        nameSuffixType = parsed.nameSuffixType || "";
      } catch {
        // use empty config
      }

      // Naming and workspace configuration only apply when creating an instance.
      if (!instanceId && planId) {
        const plan = redeemPlanService.getPlan(planId);
        if (plan && (plan.namePrefix || plan.nameSuffixType !== "userhash")) {
          payload.nickname = generateInstanceNickname(plan, {
            username,
            planInstanceCount: plan.instanceCount || 0
          });
          redeemPlanService.incrementCounter(planId);
        }
      }

      // Keep the host workspace empty so the daemon derives an isolated directory
      // from the new instance UUID. The Docker working directory is container-only.
      if (!instanceId && (payload.type === "docker" || (payload as any)?.docker)) {
        payload.processType = "docker";
        if (!payload.eventTask) payload.eventTask = { autoStart: true, autoRestart: false, autoRestartMaxTimes: 0, ignore: false };
        isolateRedeemDockerWorkspace(payload);
        payload.ie = payload.ie || "utf-8";
        payload.oe = payload.oe || "utf-8";
        payload.startCommand = payload.startCommand || "";
        payload.stopCommand = payload.stopCommand || "";
      }

      if (!productId) throw new Error("Redeem code missing productId/category id");
      if (!daemonId) throw new Error("Redeem code missing daemonId/node id");

      if (instanceId) {
        const user = userSystem.getUserByUserName(username);
        const ownsTarget = user?.instances?.some(
          (item) => item.instanceUuid === instanceId && item.daemonId === daemonId
        );
        if (!ownsTarget) {
          logger.warn(`[REDEEM] User ${username} attempted to renew an unowned instance: ${daemonId}/${instanceId}`);
          ctx.throw(403, "You can only renew instances owned by your account");
        }
      }

      logger.info(
        `[REDEEM] User ${username} ${instanceId ? "renewed" : "redeemed"} code ${code}: ${hours}h, productId=${productId}, daemonId=${daemonId}${instanceId ? `, instanceId=${instanceId}` : ""}`
      );

      const params = {
        category_id: productId,
        payload,
        username,
        node_id: daemonId,
        hours,
        instance_id: instanceId,
        code
      };

      const result = await buyOrRenewInstance(
        instanceId ? RequestAction.RENEW : RequestAction.BUY,
        params
      );
      await redeemService.consumeCode(code, userKey);
      return { ...result, daemon_id: daemonId, product_id: productId };
    });

    ctx.body = response;
  }
);

export default router;
