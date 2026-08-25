import { customAlphabet } from "nanoid";
import RedeemCode from "../entity/redeem_code";
import StorageSystem from "../common/system_storage";

const generateRedeemCode = customAlphabet(
  "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  12
);

const STORAGE_CATEGORY = "RedeemCodes";
const STORAGE_KEY = "codes";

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
}

class RedeemService {
  private _codes: RedeemCode[] | null = null;

  private normalizeCode(code: string): string {
    return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  private findCodeEntity(code: string): RedeemCode | undefined {
    const normalized = this.normalizeCode(code);
    return this.codes.find((c) => {
      const stored = this.normalizeCode(c.code);
      return stored === normalized || (normalized.length > stored.length && normalized.includes(stored));
    });
  }

  private get codes(): RedeemCode[] {
    if (this._codes === null) {
      try {
        const raw = StorageSystem.readFile(`${STORAGE_CATEGORY}/${STORAGE_KEY}.json`);
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed)) {
          this._codes = parsed;
        } else {
          this._codes = [];
        }
      } catch {
        this._codes = [];
      }
    }
    return this._codes;
  }

  private save() {
    const fs = require("fs");
    const path = require("path");
    const dir = `${STORAGE_CATEGORY}`;
    fs.mkdirSync(path.join(process.cwd(), "data", dir), { recursive: true });
    StorageSystem.writeFile(
      `${dir}/${STORAGE_KEY}.json`,
      JSON.stringify(this._codes, null, 2)
    );
  }

  private createCodeEntity(
    hours: number,
    maxUses: number,
    config: string,
    createdBy: string,
    note: string,
    batch: Pick<RedeemBatchInfo, "id" | "name" | "planId" | "planName" | "durationLabel" | "count">,
    createdAt: number
  ): RedeemCode {
    return {
      id: `${createdAt}-${generateRedeemCode()}`,
      code: generateRedeemCode(),
      hours,
      maxUses,
      usedCount: 0,
      config,
      createdBy,
      createdAt,
      note,
      batchId: batch.id,
      batchName: batch.name,
      planId: batch.planId,
      planName: batch.planName,
      durationLabel: batch.durationLabel,
      batchCount: batch.count
    };
  }

  createBatch(options: CreateRedeemBatchOptions): { batch: RedeemBatchInfo; codes: string[] } {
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
    const entities = Array.from({ length: options.count }, () =>
      this.createCodeEntity(
        options.hours,
        options.maxUses,
        options.config,
        options.createdBy,
        options.note || "",
        batchBase,
        createdAt
      )
    );
    this._codes = this.codes;
    this._codes.push(...entities);
    this.save();
    return {
      batch: {
        ...batchBase,
        unusedCount: entities.length,
        usedCount: 0,
        createdBy: options.createdBy,
        createdAt,
        note: options.note || ""
      },
      codes: entities.map((entity) => entity.code)
    };
  }

  /** Create a new redeem code. Returns the generated code string. */
  createCode(
    hours: number,
    maxUses: number,
    config: string,
    createdBy: string,
    note: string = ""
  ): string {
    return this.createBatch({ count: 1, hours, maxUses, config, createdBy, note }).codes[0];
  }

  getCodeDiagnostics(code: string): { normalized: string; total: number; matched: boolean; exhausted: boolean; samples: string[] } {
    const normalized = this.normalizeCode(code);
    const matchedEntity = this.findCodeEntity(code);
    return {
      normalized,
      total: this.codes.length,
      matched: !!matchedEntity,
      exhausted: !!matchedEntity && matchedEntity.usedCount >= matchedEntity.maxUses,
      samples: this.codes.slice(-10).map((c) => c.code)
    };
  }

  /** Validate a redeem code without consuming it. */
  checkCode(code: string): { hours: number; config: string; redeemed: boolean } | null {
    const entity = this.findCodeEntity(code);
    if (!entity) return null;
    if (entity.usedCount >= entity.maxUses) return null;
    return {
      hours: entity.hours,
      config: entity.config,
      redeemed: entity.usedCount + 1 >= entity.maxUses
    };
  }

  /** Consume a redeem code after the instance operation succeeds. */
  consumeCode(code: string): boolean {
    const entity = this.findCodeEntity(code);
    if (!entity) return false;
    if (entity.usedCount >= entity.maxUses) return false;
    entity.usedCount++;
    this.save();
    return true;
  }

  /** Validate and consume a redeem code. Returns the redeem info or null. */
  redeem(code: string): { hours: number; config: string; redeemed: boolean } | null {
    const info = this.checkCode(code);
    if (!info) return null;
    if (!this.consumeCode(code)) return null;
    return info;
  }

  /** List all redeem codes. */
  listCodes(page: number = 1, pageSize: number = 20) {
    const sorted = [...this.codes].sort((a, b) => b.createdAt - a.createdAt);
    const total = sorted.length;
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;
    const data = sorted.slice(start, start + pageSize);
    return { total, page, pageSize, maxPage, data };
  }

  /** Get codes that have never been used and are safe to sell as new cards. */
  getUnusedCodes(): RedeemCode[] {
    return this.codes.filter((c) => c.usedCount === 0);
  }

  listBatches(): RedeemBatchInfo[] {
    const batches = new Map<string, RedeemBatchInfo>();
    for (const code of this.codes) {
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
          note: code.note || ""
        });
        continue;
      }
      current.count++;
      if (code.usedCount === 0) current.unusedCount++;
      else current.usedCount++;
      current.createdAt = Math.min(current.createdAt, code.createdAt);
    }
    return [...batches.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  getBatch(batchId: string): RedeemBatchInfo | undefined {
    return this.listBatches().find((batch) => batch.id === batchId);
  }

  getUnusedCodesByBatch(batchId: string): RedeemCode[] {
    return this.codes.filter(
      (code) => (code.batchId || "legacy") === batchId && code.usedCount === 0
    );
  }

  /** Delete a batch only while none of its codes have been redeemed. */
  deleteBatch(batchId: string): { deletedCount: number } {
    // Codes created before batch tracking are grouped under the synthetic
    // "legacy" id. They may belong to unrelated historical operations, so
    // never allow a bulk delete through the batch endpoint.
    if (!batchId || batchId === "legacy") {
      throw new Error(batchId === "legacy" ? "Legacy redeem codes cannot be deleted as a batch" : "Batch not found");
    }
    const batchCodes = this.codes.filter((code) => (code.batchId || "legacy") === batchId);
    if (!batchCodes.length) throw new Error("Batch not found");
    const usedCount = batchCodes.filter((code) => code.usedCount > 0).length;
    if (usedCount > 0) throw new Error("A batch with redeemed codes cannot be deleted");
    this._codes = this.codes.filter((code) => (code.batchId || "legacy") !== batchId);
    this.save();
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
  deleteCode(id: string): boolean {
    const idx = this.codes.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.codes.splice(idx, 1);
    this.save();
    return true;
  }
}

export default new RedeemService();
