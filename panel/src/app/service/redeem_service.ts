import { customAlphabet } from "nanoid";
import RedeemCode from "../entity/redeem_code";
import Storage from "../common/storage/sys_storage";
import StorageSystem from "../common/system_storage";
import { logger } from "./log";

const generateRedeemCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 12);

const STORAGE_CATEGORY = "RedeemCodes";

/**
 * 历史遗留：早期把全部兑换码塞进单个 JSON（RedeemCodes/codes.json），
 * 进程内还永久缓存了一份，改动时全量重写。多面板下同一个码必然被兑两次。
 * 现在改为一码一键（Storage 抽象层的 <category>:<uuid>），
 * 文件后端是 data/RedeemCodes/<CODE>.json，Redis 后端是 RedeemCodes:<CODE>。
 */
const LEGACY_BUNDLE = `${STORAGE_CATEGORY}/codes.json`;

/** list/load 的并发分片，避免一次 await 上千个 promise。 */
const LOAD_CHUNK = 200;

/**
 * 管理员列表/导出需要遍历全部券码（上千次读盘，实测约 0.9 s）。
 * 这里只给「列表」这类只读路径设一个极短的内存快照，并且在任何本地写入后立即失效：
 * 兑换热路径（checkCode / consumeCode）永远直读单个键，绝不经过这个快照。
 * 多面板下后台列表最多滞后 LIST_SNAPSHOT_TTL 毫秒，不影响兑换正确性。
 */
const LIST_SNAPSHOT_TTL = 3000;


export interface RedeemBatchInfo {
  id: string;
  name: string;
  planId: string;
  planName: string;
  durationLabel: string;
  count: number;
  unusedCount: number;
  usedCount: number;
  createdBy: string;
  createdAt: number;
  note: string;
  singleUserOnly: boolean;
}

export interface CreateRedeemBatchOptions {
  count: number;
  hours: number;
  maxUses: number;
  config: string;
  createdBy: string;
  note?: string;
  planId?: string;
  planName?: string;
  durationLabel?: string;
  singleUserOnly?: boolean;
}

class RedeemService {
  private initialized = false;
  /** 仅服务管理员列表/导出的短时快照，任何写入都会作废。 */
  private listSnapshot: { at: number; data: RedeemCode[] } | null = null;

  /**
   * 启动时调用一次：
   * 1) 把历史的 RedeemCodes/codes.json 拆成一码一键（幂等，跑完把原文件挪走备份）
   * 2) 当前存储后端为空但磁盘上已有按码文件时（例如刚从文件后端切到 Redis），按文件补灌一遍
   */
  async initialize() {
    if (this.initialized) return;
    this.initialized = true;
    try {
      await this.migrateLegacyBundle();
      await this.bootstrapFromFilesIfEmpty();
    } catch (err) {
      logger.error(`[RedeemCodes] Initialize failed: ${(err as Error)?.message ?? err}`);
    }
  }

  public normalizeCode(code: string): string {
    return String(code || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
  }

  private normalizeUserKey(userKey: string = ""): string {
    return String(userKey || "")
      .trim()
      .toLowerCase();
  }

  /** 存储主键就是规范化后的券码，因此「查码」= 一次按主键读取。 */
  private keyOf(entity: RedeemCode): string {
    const key = this.normalizeCode(entity.code);
    return key || String(entity.id || "");
  }

  private async store(entity: RedeemCode) {
    await Storage.getStorage().store(STORAGE_CATEGORY, this.keyOf(entity), entity);
    this.listSnapshot = null;
  }

  private async removeKey(key: string) {
    await Storage.getStorage().delete(STORAGE_CATEGORY, key);
    this.listSnapshot = null;
  }

  private async loadKey(key: string): Promise<RedeemCode | null> {
    if (!key) return null;
    try {
      return (await Storage.getStorage().load(STORAGE_CATEGORY, RedeemCode, key)) ?? null;
    } catch {
      return null;
    }
  }

  private async listKeys(): Promise<string[]> {
    try {
      return await Storage.getStorage().list(STORAGE_CATEGORY);
    } catch (err) {
      logger.error(`[RedeemCodes] list failed: ${(err as Error)?.message ?? err}`);
      return [];
    }
  }

  private async listAll(): Promise<RedeemCode[]> {
    const now = Date.now();
    if (this.listSnapshot && now - this.listSnapshot.at < LIST_SNAPSHOT_TTL) {
      return this.listSnapshot.data;
    }
    const keys = await this.listKeys();
    const result: RedeemCode[] = [];
    for (let i = 0; i < keys.length; i += LOAD_CHUNK) {
      const slice = keys.slice(i, i + LOAD_CHUNK);
      const loaded = await Promise.all(slice.map((key) => this.loadKey(key)));
      for (const entity of loaded) {
        if (entity && entity.code) result.push(entity);
      }
    }
    this.listSnapshot = { at: now, data: result };
    return result;
  }

  /**
   * 定位一个码：先按主键直读（一次读盘），未命中再兼容「长文本里夹着券码」的历史用法。
   * 兼容分支才扫描键列表，且只加载命中的那一个实体。
   */
  private async resolve(normalized: string): Promise<RedeemCode | null> {
    if (!normalized) return null;
    const direct = await this.loadKey(normalized);
    if (direct) return direct;
    const keys = await this.listKeys();
    const hit = keys.find((key) => key.length < normalized.length && normalized.includes(key));
    if (!hit) return null;
    return this.loadKey(hit);
  }

  private createCodeEntity(
    hours: number,
    maxUses: number,
    config: string,
    createdBy: string,
    note: string,
    batch: Pick<RedeemBatchInfo, "id" | "name" | "planId" | "planName" | "durationLabel" | "count">,
    createdAt: number,
    singleUserOnly: boolean
  ): RedeemCode {
    const entity = new RedeemCode();
    entity.id = `${createdAt}-${generateRedeemCode()}`;
    entity.code = generateRedeemCode();
    entity.hours = hours;
    entity.maxUses = maxUses;
    entity.usedCount = 0;
    entity.singleUserOnly = singleUserOnly;
    entity.redeemedUsers = [];
    entity.config = config;
    entity.createdBy = createdBy;
    entity.createdAt = createdAt;
    entity.note = note;
    entity.batchId = batch.id;
    entity.batchName = batch.name;
    entity.planId = batch.planId;
    entity.planName = batch.planName;
    entity.durationLabel = batch.durationLabel;
    entity.batchCount = batch.count;
    return entity;
  }

  async createBatch(options: CreateRedeemBatchOptions): Promise<{ batch: RedeemBatchInfo; codes: string[] }> {
    const createdAt = Date.now();
    const batchId = `batch-${createdAt}-${generateRedeemCode()}`;
    const planName = options.planName?.trim() || "自定义套餐";
    const durationLabel = options.durationLabel?.trim() || `${options.hours} 小时`;
    const batchName = `${planName}｜${durationLabel}｜${options.count}个｜${new Date(createdAt).toLocaleString("zh-CN", { hour12: false })}`;
    const batchBase = {
      id: batchId,
      name: batchName,
      planId: options.planId?.trim() || "",
      planName,
      durationLabel,
      count: options.count
    };

    // 主键唯一性只查一次键列表，不逐个实体读盘。
    const knownKeys = new Set(await this.listKeys());
    const entities: RedeemCode[] = [];
    let guard = 0;
    while (entities.length < options.count) {
      if (++guard > options.count * 40 + 100) throw new Error("Failed to generate unique redeem codes");
      const entity = this.createCodeEntity(
        options.hours,
        options.maxUses,
        options.config,
        options.createdBy,
        options.note || "",
        batchBase,
        createdAt,
        Boolean(options.singleUserOnly)
      );
      const key = this.keyOf(entity);
      if (!key || knownKeys.has(key)) continue;
      knownKeys.add(key);
      entities.push(entity);
    }
    for (const entity of entities) {
      await this.store(entity);
    }
    return {
      batch: {
        ...batchBase,
        unusedCount: entities.length,
        usedCount: 0,
        createdBy: options.createdBy,
        createdAt,
        note: options.note || "",
        singleUserOnly: Boolean(options.singleUserOnly)
      },
      codes: entities.map((entity) => entity.code)
    };
  }

  /** Create a new redeem code. Returns the generated code string. */
  async createCode(
    hours: number,
    maxUses: number,
    config: string,
    createdBy: string,
    note: string = ""
  ): Promise<string> {
    const { codes } = await this.createBatch({ count: 1, hours, maxUses, config, createdBy, note });
    return codes[0];
  }

  async getCodeDiagnostics(code: string): Promise<{
    normalized: string;
    total: number;
    matched: boolean;
    exhausted: boolean;
    samples: string[];
  }> {
    const normalized = this.normalizeCode(code);
    const keys = await this.listKeys();
    const entity = await this.resolve(normalized);
    return {
      normalized,
      total: keys.length,
      matched: !!entity,
      exhausted: !!entity && entity.usedCount >= entity.maxUses,
      samples: keys.slice(-10)
    };
  }

  /** Validate a redeem code without consuming it. */
  async checkCode(
    code: string,
    userKey: string = ""
  ): Promise<{ hours: number; config: string; redeemed: boolean } | null> {
    const entity = await this.resolve(this.normalizeCode(code));
    if (!entity) return null;
    if (entity.usedCount >= entity.maxUses) return null;
    const normalizedUser = this.normalizeUserKey(userKey);
    const redeemedUsers = Array.isArray(entity.redeemedUsers) ? entity.redeemedUsers : [];
    if (
      entity.singleUserOnly &&
      normalizedUser &&
      redeemedUsers.map((item) => this.normalizeUserKey(item)).includes(normalizedUser)
    )
      return null;
    return {
      hours: entity.hours,
      config: entity.config,
      redeemed: entity.usedCount + 1 >= entity.maxUses
    };
  }

  /**
   * Consume a redeem code after the instance operation succeeds.
   * 读改写只落在这一个键上：文件后端是单文件原子 rename，Redis 后端是单 key SET。
   * 并发串行由调用方的 execWithMutexId(REDEEM_MUTATION_LOCK) 保证。
   */
  async consumeCode(code: string, userKey: string = ""): Promise<boolean> {
    const entity = await this.resolve(this.normalizeCode(code));
    if (!entity) return false;
    if (entity.usedCount >= entity.maxUses) return false;
    const normalizedUser = this.normalizeUserKey(userKey);
    const redeemedUsers = Array.isArray(entity.redeemedUsers) ? entity.redeemedUsers : [];
    if (
      entity.singleUserOnly &&
      normalizedUser &&
      redeemedUsers.map((item) => this.normalizeUserKey(item)).includes(normalizedUser)
    )
      return false;
    entity.usedCount = Number(entity.usedCount || 0) + 1;
    entity.redeemedUsers = normalizedUser
      ? Array.from(new Set([...redeemedUsers, normalizedUser]))
      : redeemedUsers;
    await this.store(entity);
    return true;
  }

  /** Validate and consume a redeem code. Returns the redeem info or null. */
  async redeem(
    code: string,
    userKey: string = ""
  ): Promise<{ hours: number; config: string; redeemed: boolean } | null> {
    const info = await this.checkCode(code, userKey);
    if (!info) return null;
    if (!(await this.consumeCode(code, userKey))) return null;
    return info;
  }

  private matchesPlan(code: RedeemCode, planId: string): boolean {
    if (code.planId) return code.planId === planId;
    try {
      return JSON.parse(code.config)?.planId === planId;
    } catch {
      return false;
    }
  }

  /** List redeem codes, optionally scoped to a plan. */
  async listCodes(page: number = 1, pageSize: number = 20, planId?: string) {
    const codes = await this.listAll();
    const sorted = codes
      .filter((code) => !planId || this.matchesPlan(code, planId))
      .sort((a, b) => b.createdAt - a.createdAt);
    const total = sorted.length;
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;
    const data = sorted.slice(start, start + pageSize);
    return { total, page, pageSize, maxPage, data };
  }

  /** Get codes that have never been used and are safe to sell as new cards. */
  async getUnusedCodes(planId?: string): Promise<RedeemCode[]> {
    return (await this.listAll()).filter(
      (code) => code.usedCount === 0 && (!planId || this.matchesPlan(code, planId))
    );
  }

  async listBatches(): Promise<RedeemBatchInfo[]> {
    const batches = new Map<string, RedeemBatchInfo>();
    for (const code of await this.listAll()) {
      const id = code.batchId || "legacy";
      const current = batches.get(id);
      if (!current) {
        batches.set(id, {
          id,
          name: code.batchName || "历史未分组",
          planId: code.planId || "",
          planName: code.planName || "历史兑换码",
          durationLabel: code.durationLabel || this.formatDuration(code.hours),
          count: 1,
          unusedCount: code.usedCount === 0 ? 1 : 0,
          usedCount: code.usedCount > 0 ? 1 : 0,
          createdBy: code.createdBy,
          createdAt: code.createdAt,
          note: code.note || "",
          singleUserOnly: Boolean(code.singleUserOnly)
        });
        continue;
      }
      current.count++;
      if (code.usedCount === 0) current.unusedCount++;
      else current.usedCount++;
      current.createdAt = Math.min(current.createdAt, code.createdAt);
      current.singleUserOnly = current.singleUserOnly || Boolean(code.singleUserOnly);
    }
    return [...batches.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  async getBatch(batchId: string): Promise<RedeemBatchInfo | undefined> {
    return (await this.listBatches()).find((batch) => batch.id === batchId);
  }

  async getUnusedCodesByBatch(batchId: string): Promise<RedeemCode[]> {
    return (await this.listAll()).filter(
      (code) => (code.batchId || "legacy") === batchId && code.usedCount === 0
    );
  }

  /** Delete a batch only while none of its codes have been redeemed. */
  async deleteBatch(batchId: string): Promise<{ deletedCount: number }> {
    // Codes created before batch tracking are grouped under the synthetic
    // "legacy" id. They may belong to unrelated historical operations, so
    // never allow a bulk delete through the batch endpoint.
    if (!batchId || batchId === "legacy") {
      throw new Error(
        batchId === "legacy" ? "Legacy redeem codes cannot be deleted as a batch" : "Batch not found"
      );
    }
    const all = await this.listAll();
    const batchCodes = all.filter((code) => (code.batchId || "legacy") === batchId);
    if (!batchCodes.length) throw new Error("Batch not found");
    const usedCount = batchCodes.filter((code) => code.usedCount > 0).length;
    if (usedCount > 0) throw new Error("A batch with redeemed codes cannot be deleted");
    for (const code of batchCodes) {
      await this.removeKey(this.keyOf(code));
    }
    return { deletedCount: batchCodes.length };
  }

  private formatDuration(hours: number): string {
    if (hours >= 876000) return "永久";
    if (hours % 8760 === 0) return `${hours / 8760}年`;
    if (hours % 720 === 0) return `${hours / 720}个月`;
    if (hours % 24 === 0) return `${hours / 24}天`;
    return `${hours}小时`;
  }

  /** Delete a redeem code by id. */
  async deleteCode(id: string): Promise<boolean> {
    if (!id) return false;
    const all = await this.listAll();
    const target = all.find((c) => c.id === id);
    if (!target) return false;
    await this.removeKey(this.keyOf(target));
    return true;
  }

  // ─── 迁移 ───────────────────────────────────────────────────────────

  /** 把单文件大 JSON 拆成一码一键，然后原样备份走，不再放回分类目录。 */
  private async migrateLegacyBundle() {
    if (!StorageSystem.fileExists(LEGACY_BUNDLE)) return;
    let parsed: any;
    try {
      parsed = JSON.parse(StorageSystem.readFile(LEGACY_BUNDLE));
    } catch (err) {
      logger.error(
        `[RedeemCodes] Legacy bundle is not valid JSON, left untouched: ${(err as Error)?.message ?? err}`
      );
      return;
    }
    if (!Array.isArray(parsed)) {
      logger.error("[RedeemCodes] Legacy bundle is not an array, left untouched.");
      return;
    }
    let migrated = 0;
    let skipped = 0;
    const seen = new Set<string>();
    for (const raw of parsed) {
      if (!raw || typeof raw !== "object") {
        skipped++;
        continue;
      }
      const entity = Object.assign(new RedeemCode(), raw);
      const key = this.keyOf(entity);
      if (!key) {
        skipped++;
        continue;
      }
      if (seen.has(key)) {
        logger.warn(`[RedeemCodes] Duplicate code during migration, keeping the first: ${key}`);
        skipped++;
        continue;
      }
      seen.add(key);
      await this.store(entity);
      migrated++;
    }
    // 挪到分类目录之外，避免被 list() 当成一个券码。
    const backup = `${STORAGE_CATEGORY}-legacy-bundle-${Date.now()}.json`;
    try {
      StorageSystem.writeFile(backup, StorageSystem.readFile(LEGACY_BUNDLE));
      StorageSystem.deleteFile(LEGACY_BUNDLE);
    } catch (err) {
      logger.warn(`[RedeemCodes] Migrated but failed to archive legacy bundle: ${(err as Error)?.message ?? err}`);
    }
    logger.info(
      `[RedeemCodes] Migrated legacy bundle -> one key per code: ${migrated} migrated, ${skipped} skipped, archive ${backup}`
    );
  }

  /**
   * 当前存储后端一个码都没有、但磁盘上已经有按码文件时（典型场景：文件后端切到 Redis），
   * 按文件补灌一遍。文件后端下 list() 为空即目录为空，这里是空操作。
   */
  private async bootstrapFromFilesIfEmpty() {
    const existing = await this.listKeys();
    if (existing.length) return;
    let files: string[] = [];
    try {
      files = StorageSystem.readDir(STORAGE_CATEGORY);
    } catch {
      return;
    }
    const targets = files.filter((p) => p.toLowerCase().endsWith(".json") && !p.includes(".tmp"));
    if (!targets.length) return;
    let imported = 0;
    for (const relative of targets) {
      try {
        const entity = Object.assign(new RedeemCode(), JSON.parse(StorageSystem.readFile(relative)));
        if (!this.keyOf(entity)) continue;
        await this.store(entity);
        imported++;
      } catch {
        // 单个坏文件不影响整体补灌
      }
    }
    if (imported) logger.info(`[RedeemCodes] Bootstrapped ${imported} code(s) from files into the active backend`);
  }
}

export default new RedeemService();
