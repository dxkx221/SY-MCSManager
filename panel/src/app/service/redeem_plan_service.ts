import { customAlphabet } from "nanoid";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import RedeemPlan, { planDurationToHours } from "../entity/redeem_plan";
import StorageSystem from "../common/system_storage";

const STORAGE_CATEGORY = "RedeemPlans";
const STORAGE_KEY = "plans";
const DEFAULT_DOCKER_WORKING_DIR = "/data";
const TOOLDELTA_IMAGE_REPOSITORY = process.env.REDEEM_TOOL_IMAGE_REPOSITORY || "";

const randomLower = customAlphabet("abcdefghijklmnopqrstuvwxyz", 6);

export function isolateRedeemDockerWorkspace(config: any) {
  const docker = config.docker && typeof config.docker === "object" ? config.docker : {};
  const image = typeof docker.image === "string" ? docker.image.trim() : "";
  const requestedWorkingDir = String(docker.workingDir || config.cwd || "").trim();
  const isToolDeltaImage = Boolean(TOOLDELTA_IMAGE_REPOSITORY) && (
    image === TOOLDELTA_IMAGE_REPOSITORY ||
    image.startsWith(`${TOOLDELTA_IMAGE_REPOSITORY}:`) ||
    image.startsWith(`${TOOLDELTA_IMAGE_REPOSITORY}@`)
  );

  // The daemon assigns an isolated host directory from the new instance UUID
  // when cwd is empty. workingDir is only the mount target inside the container.
  config.cwd = "";
  docker.workingDir = isToolDeltaImage || !requestedWorkingDir || requestedWorkingDir === "/"
    ? DEFAULT_DOCKER_WORKING_DIR
    : requestedWorkingDir;
  if (docker.memorySwap == null) docker.memorySwap = 0;
  if (docker.memorySwappiness == null) docker.memorySwappiness = 0;
  config.docker = docker;
  return config;
}

/**
 * Generate instance nickname from a plan's naming config + user context.
 */
export interface PlanNamingContext {
  username: string;
  planInstanceCount: number;
}
export function generateInstanceNickname(plan: RedeemPlan, ctx: PlanNamingContext): string {
  const prefix = plan.namePrefix || "";
  let suffix = "";

  switch (plan.nameSuffixType) {
    case "username":
      suffix = ctx.username;
      break;
    case "userhash":
      let hash = 0;
      for (let i = 0; i < ctx.username.length; i++) {
        hash = ((hash << 5) - hash) + ctx.username.charCodeAt(i);
        hash |= 0;
      }
      suffix = Math.abs(hash).toString(16).slice(0, 6);
      break;
    case "increment":
      suffix = String(ctx.planInstanceCount + 1);
      break;
    case "custom":
      suffix = plan.nameSuffixValue || "";
      break;
    case "random":
      suffix = randomLower();
      break;
    default:
      suffix = "";
  }

  return prefix + suffix || ("App-" + ctx.username);
}

/**
 * Generate a full IGlobalInstanceConfig from a RedeemPlan.
 */
export function planToInstanceConfig(plan: RedeemPlan): Partial<IGlobalInstanceConfig> {
  const config: any = {};

  const docker: any = {};
  if (plan.image) docker.image = plan.image;
  if (plan.memory > 0) docker.memory = plan.memory;
  if (plan.cpu > 0) docker.cpuUsage = plan.cpu;
  docker.networkMode = plan.networkMode?.trim() || "bridge";
  if (plan.portsEnabled && plan.ports) docker.ports = plan.ports.split("\n").map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(plan.extraVolumes) && plan.extraVolumes.length) docker.extraVolumes = [...plan.extraVolumes];
  if (plan.envEnabled && plan.env) docker.env = plan.env.split("\n").map((s) => s.trim()).filter(Boolean);
  if (plan.maxSpace > 0) docker.maxSpace = plan.maxSpace;

  if (Object.keys(docker).length > 0) config.docker = docker;
  if (plan.startupCmd) config.startCommand = plan.startupCmd;
  if (plan.stopCmd) config.stopCommand = plan.stopCmd;
  if (plan.cwd) config.cwd = plan.cwd;
  config.type = "docker";
  config.processType = "docker";
  isolateRedeemDockerWorkspace(config);
  config.ie = "utf-8";
  config.oe = "utf-8";
  config.startCommand = config.startCommand || "";
  config.stopCommand = config.stopCommand || "";
  config.eventTask = {
    autoStart: true,
    autoRestart: false,
    autoRestartMaxTimes: 0,
    ignore: false
  };

  return config;
}

class RedeemPlanService {
  private _plans: RedeemPlan[] | null = null;

  private get plans(): RedeemPlan[] {
    if (this._plans === null) {
      try {
        const raw = StorageSystem.readFile(`${STORAGE_CATEGORY}/${STORAGE_KEY}.json`);
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed)) {
          this._plans = parsed;
        } else {
          this._plans = [];
        }
      } catch {
        this._plans = [];
      }
    }
    return this._plans;
  }

  private save() {
    const fs = require("fs");
    const path = require("path");
    const dir = `${STORAGE_CATEGORY}`;
    fs.mkdirSync(path.join(process.cwd(), "data", dir), { recursive: true });
    StorageSystem.writeFile(
      `${dir}/${STORAGE_KEY}.json`,
      JSON.stringify(this._plans, null, 2)
    );
  }

  createPlan(plan: Omit<RedeemPlan, "id" | "createdAt" | "supplyApiTokenHash">): RedeemPlan {
    const entity: RedeemPlan = {
      ...plan,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      supplyApiTokenHash: ""
    } as RedeemPlan;
    this._plans = this.plans;
    this._plans.push(entity);
    this.save();
    return entity;
  }

  updatePlan(id: string, updates: Partial<Omit<RedeemPlan, "id" | "createdAt" | "createdBy" | "supplyApiTokenHash">>): RedeemPlan | null {
    const idx = this.plans.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    // A partial update must not erase fields the caller did not send: spreading
    // undefined values would overwrite name/image/etc. with undefined.
    const defined: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) defined[key] = value;
    }
    this.plans[idx] = { ...this.plans[idx], ...defined };
    this.save();
    return this.plans[idx];
  }

  getPlan(id: string): RedeemPlan | null {
    return this.plans.find((p) => p.id === id) ?? null;
  }

  getClientPlan(plan: RedeemPlan): Omit<RedeemPlan, "supplyApiTokenHash"> & { supplyApiEnabled: boolean } {
    const { supplyApiTokenHash, ...clientPlan } = plan;
    return { ...clientPlan, supplyApiEnabled: Boolean(supplyApiTokenHash) };
  }

  rotateSupplyApiToken(id: string): { token: string; plan: RedeemPlan } | null {
    const plan = this.getPlan(id);
    if (!plan) return null;
    const token = randomBytes(32).toString("hex");
    plan.supplyApiTokenHash = createHash("sha256").update(token).digest("hex");
    this.save();
    return { token, plan };
  }

  disableSupplyApi(id: string): RedeemPlan | null {
    const plan = this.getPlan(id);
    if (!plan) return null;
    plan.supplyApiTokenHash = "";
    this.save();
    return plan;
  }

  verifySupplyApiToken(plan: RedeemPlan, token: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(plan.supplyApiTokenHash || "")) return false;
    if (!/^[a-f0-9]{64}$/i.test(token || "")) return false;
    const providedHash = createHash("sha256").update(token).digest();
    const savedHash = Buffer.from(plan.supplyApiTokenHash, "hex");
    return savedHash.length === providedHash.length && timingSafeEqual(savedHash, providedHash);
  }

  listPlans(): Array<Omit<RedeemPlan, "supplyApiTokenHash"> & { supplyApiEnabled: boolean }> {
    return [...this.plans]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((plan) => this.getClientPlan(plan));
  }

  deletePlan(id: string): boolean {
    const idx = this.plans.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.plans.splice(idx, 1);
    this.save();
    return true;
  }

  incrementCounter(id: string): void {
    const plan = this.plans.find((p) => p.id === id);
    if (plan) {
      plan.instanceCount = (plan.instanceCount || 0) + 1;
      this.save();
    }
  }
}

export default new RedeemPlanService();
