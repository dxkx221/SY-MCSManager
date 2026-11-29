<script setup lang="ts">
import type { LayoutCard } from "@/types";
import {
  listRedeemCodes,
  createRedeemCode,
  batchCreateRedeemCodes,
  deleteRedeemCodes,
  deleteRedeemBatch,
  exportRedeemBatch,
  listRedeemBatches,
  listRedeemPlans,
  type RedeemBatchItem,
  type RedeemCodeItem,
  type RedeemPlanItem
} from "@/services/apis/redeem";
import {
  CalendarOutlined,
  ClockCircleOutlined,
  CodeOutlined,
  DownOutlined,
  DownloadOutlined,
  GiftOutlined,
  InboxOutlined,
  DeleteOutlined,
  UserOutlined
} from "@ant-design/icons-vue";
import { remoteNodeList } from "@/services/apis";
import { message, Modal } from "ant-design-vue";
import { reportErrorMsg } from "@/tools/validator";
import { computed, onMounted, ref, type ComponentPublicInstance } from "vue";
import { t } from "@/lang/i18n";

withDefaults(defineProps<{ card: LayoutCard; embedded?: boolean; hideCodeDetails?: boolean }>(), {
  embedded: false,
  hideCodeDetails: false
});

const DUR = [
  { label: "小时", value: "hour" },
  { label: "天", value: "day" },
  { label: "月 (30天)", value: "month" },
  { label: "年 (365天)", value: "year" },
  { label: "永久", value: "permanent" }
];

function u2h(u: string, v: number) {
  switch (u) { case "day": return v * 24; case "month": return v * 720; case "year": return v * 8760; case "permanent": return 876000; default: return v; }
}
function pd(p: RedeemPlanItem) {
  return p.durationUnit === "permanent" ? "永久" : `${p.durationValue} ${{ hour: "小时", day: "天", month: "月", year: "年" }[p.durationUnit] || "小时"}`;
}
function fh(h: number) {
  if (h >= 876000) return "永久";
  if (h % 8760 === 0) return `${h / 8760} 年`;
  if (h % 720 === 0) return `${h / 720} 月`;
  if (h % 24 === 0) return `${h / 24} 天`;
  return `${h} 小时`;
}

const codes = ref<RedeemCodeItem[]>([]);
const batches = ref<RedeemBatchItem[]>([]);
const sel = ref<string[]>([]);
const l = ref(false);
const showCodeDetails = ref(false);
const showCreateGroup = ref(false);
const openBatchActions = ref<string>();
let batchActionTrigger: HTMLElement | null = null;

const setBatchActionsOpen = (id: string, open: boolean) => {
  if (open) openBatchActions.value = id;
  else if (openBatchActions.value === id) openBatchActions.value = undefined;
};

const focusBatchActions = (button: Element | ComponentPublicInstance | null) => {
  const element = button instanceof HTMLElement ? button : (button as ComponentPublicInstance | null)?.$el;
  if (element instanceof HTMLElement) {
    requestAnimationFrame(() => element.isConnected && element.focus());
  }
};

const closeBatchActions = () => {
  openBatchActions.value = undefined;
  batchActionTrigger?.focus();
};

const totalBatchCodes = computed(() => batches.value.reduce((sum, batch) => sum + batch.count, 0));
const totalUnusedCodes = computed(() => batches.value.reduce((sum, batch) => sum + batch.unusedCount, 0));

const cols = [
  { title: "兑换码", key: "c", width: 180, fixed: "left" as const },
  { title: "时长", key: "h", width: 80 },
  { title: "使用", key: "u", width: 60 },
  { title: "备注", key: "n", ellipsis: true },
  { title: "创建", key: "by", width: 90 },
  { title: "时间", key: "at", width: 140 }
];

const lc = async () => {
  l.value = true;
  try { const r = await listRedeemCodes().execute({ params: { pageSize: 200 } }); codes.value = r.value?.data ?? []; }
  catch (e: any) { reportErrorMsg(e); }
  finally { l.value = false; }
};

const lb = async () => {
  try {
    const r = await listRedeemBatches().execute();
    batches.value = r.value ?? [];
  } catch (e: any) {
    reportErrorMsg(e);
  }
};

const dc = async () => {
  if (!sel.value.length) return;
  Modal.confirm({
    title: "确定删除", content: `删除 ${sel.value.length} 个兑换码？`, okText: "删除", okType: "danger", cancelText: "取消",
    onOk: async () => { try { await deleteRedeemCodes().execute({ data: sel.value }); message.success("已删除"); lc(); } catch (e: any) { reportErrorMsg(e); } }
  });
};

const pid = ref<string | undefined>(undefined);
const mode = ref<"plan" | "custom">("plan");
const count = ref(1);
const du = ref("hour"), dv = ref(24), mx = ref(1), nt = ref("");
const singleUserOnly = ref(true);
const img = ref(""), mdaemon = ref("");
const gl = ref(false);
const gr = ref<{ code?: string; codes?: string[]; count?: number; batch?: RedeemBatchItem } | null>(null);
const plans = ref<RedeemPlanItem[]>([]), nds = ref<any[]>([]);

const gdaemon = computed(() => pid.value ? (plans.value.find(p => p.id === pid.value)?.daemonId ?? "") : mdaemon.value);
const gh = computed(() => du.value === "permanent" ? 876000 : u2h(du.value, dv.value));

const onModeChange = () => {
  gr.value = null;
  if (mode.value === "custom") pid.value = undefined;
};

const openCreateGroup = () => {
  gr.value = null;
  showCreateGroup.value = true;
};

const onp = (id: any) => {
  const planId = typeof id === "string" ? id : undefined;
  pid.value = planId;
  if (planId) {
    mode.value = "plan";
    const p = plans.value.find(x => x.id === planId);
    if (p) { du.value = p.durationUnit || "hour"; dv.value = p.durationValue || 24; nt.value = p.note || ""; }
  }
};

const onSelChange = (keys: any[]) => {
  sel.value = keys.map(String);
};

const exportGenerated = () => {
  if (!gr.value) return;
  const codes = gr.value.codes?.length ? gr.value.codes : [gr.value.code].filter(Boolean);
  if (!codes.length) return;
  const selectedPlan = plans.value.find((plan) => plan.id === pid.value);
  const planName = gr.value.batch?.planName || selectedPlan?.name || "自定义套餐";
  const durationLabel = gr.value.batch?.durationLabel || fh(gh.value).replace(/\s/g, "");
  const header = `套餐：${planName}｜时长：${durationLabel}｜数量：${codes.length}`;
  const body = [header, ...codes].join('\n');
  const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = `${planName}_${durationLabel}_${codes.length}个`.replace(/[\\/:*?"<>|]/g, "_");
  a.download = `${safeName}.txt`;
  a.click();
  URL.revokeObjectURL(url);
  message.success(`已导出 ${codes.length} 个兑换码`);
};

const exportBatch = async (batch: RedeemBatchItem) => {
  try {
    await exportRedeemBatch(batch);
    message.success(`已导出 ${batch.unusedCount} 个未使用兑换码`);
  } catch (error: any) {
    reportErrorMsg(error);
  }
};

const deleteBatch = (batch: RedeemBatchItem) => {
  if (batch.usedCount > 0) {
    message.warning("该分组已有兑换码使用，需保留交易记录，不能删除");
    return;
  }
  Modal.confirm({
    title: "删除兑换码分组",
    content: `确定删除“${batch.planName || "自定义套餐"}”的 ${batch.count} 个未使用兑换码吗？删除后不可恢复。`,
    okText: "删除分组",
    okType: "danger",
    cancelText: "取消",
    onOk: async () => {
      try {
        await deleteRedeemBatch(batch.id)().execute();
        message.success("兑换码分组已删除");
        await Promise.all([lc(), lb()]);
      } catch (error: any) {
        reportErrorMsg(error);
      }
    }
  });
};

const dg = async () => {
  const usePlan = mode.value === "plan" && !!pid.value;
  if (mode.value === "plan" && !pid.value) { message.warning("请选择套餐"); return; }
  if (!usePlan && !img.value.trim()) { message.warning("请输入 Docker 镜像"); return; }
  if (!gdaemon.value) { message.warning("请选择部署节点"); return; }
  if (count.value < 1 || count.value > 500) { message.warning("生成数量需在 1 到 500 之间"); return; }
  gl.value = true;
  try {
    let cfg: any = {};
    if (usePlan) cfg.planId = pid.value;
    else cfg = { config: { nickname: img.value.trim(), type: "docker", docker: { image: img.value.trim(), memorySwap: 0, memorySwappiness: 0 } }, daemonId: gdaemon.value, productId: 1 };
    const data = { hours: gh.value, maxUses: mx.value, config: JSON.stringify(cfg), note: nt.value || undefined, planId: usePlan ? pid.value : undefined, singleUserOnly: singleUserOnly.value };
    if (count.value === 1) {
      const r = await createRedeemCode().execute({ data });
      gr.value = r.value ?? null;
      message.success("兑换码已生成");
    } else {
      const r = await batchCreateRedeemCodes().execute({ data: { ...data, count: count.value } });
      gr.value = r.value ?? null;
      message.success(`已生成 ${r.value?.count ?? count.value} 个兑换码`);
    }
    await Promise.all([lc(), lb()]);
  } catch (e: any) { reportErrorMsg(e); }
  finally { gl.value = false; }
};

onMounted(async () => {
  await Promise.all([lc(), lb()]);
  try {
    const pr = await listRedeemPlans().execute();
    plans.value = pr.value ?? [];
  } catch (e: any) {
    plans.value = [];
    reportErrorMsg(e);
  }

  try {
    const nr = await remoteNodeList().execute();
    nds.value = nr.value ?? [];
  } catch {
    // 节点列表只影响手动生成配置，不应影响套餐模式读取服务器套餐。
    nds.value = [];
  }
});
</script>

<template>
  <CardPanel :class="{ 'redeem-manage-embedded': embedded }">
    <template #title>{{ card.title || "兑换码管理" }}</template>
    <template #body>
      <div class="redeem-root">

        <div class="redeem-heading">
          <div>
            <div class="redeem-title">兑换码分组</div>
            <div class="redeem-subtitle">每次创建自动生成一个独立分组，后续直接按组导出上架。</div>
          </div>
          <div class="redeem-stats">
            <div class="stat-item"><strong>{{ batches.length }}</strong><span>分组</span></div>
            <div class="stat-item"><strong>{{ totalBatchCodes }}</strong><span>总码数</span></div>
            <div class="stat-item"><strong>{{ totalUnusedCodes }}</strong><span>可导出</span></div>
          </div>
          <a-button type="primary" class="heading-create-button" @click="openCreateGroup">
            <template #icon><GiftOutlined /></template>
            创建分组
          </a-button>
        </div>

        <!-- ═══ 分组列表 ═══ -->
        <section class="batch-section">
          <div class="section-heading batch-heading">
            <span class="section-icon"><InboxOutlined /></span>
            <div>
              <div class="section-title">已创建分组</div>
              <div class="section-desc">按创建时间倒序排列，只导出尚未使用的兑换码</div>
            </div>
          </div>

          <div v-if="batches.length" class="batch-list">
            <article v-for="batch in batches" :key="batch.id" class="batch-card">
              <div class="batch-main">
                <div class="batch-name" :title="batch.name">{{ batch.planName || "自定义套餐" }}</div>
                <div class="batch-meta">
                  <span><ClockCircleOutlined />{{ batch.durationLabel }}</span>
                  <span><CalendarOutlined />{{ new Date(batch.createdAt).toLocaleString('zh-CN') }}</span>
                  <span><UserOutlined />{{ batch.createdBy }}</span>
                </div>
                <div v-if="batch.note" class="batch-note">{{ batch.note }}</div>
              </div>

              <div class="batch-counts">
                <div><strong>{{ batch.count }}</strong><span>创建</span></div>
                <div><strong>{{ batch.unusedCount }}</strong><span>可导出</span></div>
                <div><strong>{{ batch.usedCount }}</strong><span>已使用</span></div>
              </div>

              <div class="batch-actions">
                <a-button
                  type="primary"
                  class="batch-export-button"
                  :disabled="batch.unusedCount === 0"
                  title="导出该分组全部未使用兑换码"
                  @click="exportBatch(batch)"
                >
                  <template #icon><DownloadOutlined /></template>
                  导出此组
                </a-button>
                <a-dropdown
                  v-if="batch.usedCount === 0"
                  :open="openBatchActions === batch.id"
                  :trigger="['click']"
                  placement="bottomRight"
                  @open-change="setBatchActionsOpen(batch.id, $event)"
                >
                  <a-button
                    :aria-expanded="openBatchActions === batch.id"
                    @click="batchActionTrigger = $event.currentTarget as HTMLElement"
                  >
                    {{ t("NAV_MORE_ACTIONS") }} <DownOutlined aria-hidden="true" />
                  </a-button>
                  <template #overlay>
                    <div class="batch-action-dropdown" @keydown.esc.stop.prevent="closeBatchActions">
                      <a-button
                        v-if="openBatchActions === batch.id"
                        :ref="focusBatchActions"
                        type="text"
                        danger
                        block
                        @click="closeBatchActions(); deleteBatch(batch)"
                      >
                        <template #icon><DeleteOutlined /></template>
                        {{ t("TXT_CODE_6f2c1806") }}
                      </a-button>
                    </div>
                  </template>
                </a-dropdown>
                <span v-if="batch.usedCount > 0" class="batch-delete-hint">含已使用兑换码，不可删除</span>
              </div>
            </article>
          </div>

          <div v-else class="batch-empty-state">
            <InboxOutlined />
            <strong>还没有兑换码分组</strong>
            <span>在左侧完成第一次创建后，分组会出现在这里。</span>
          </div>
        </section>

        <!-- ═══ 高级明细 ═══ -->
        <section v-if="!hideCodeDetails" class="code-details-section">
          <button
            class="details-toggle"
            type="button"
            :aria-expanded="showCodeDetails"
            @click="showCodeDetails = !showCodeDetails"
          >
            <span><CodeOutlined />兑换码明细与删除</span>
            <span>{{ showCodeDetails ? "收起" : "展开" }}</span>
          </button>
          <div v-if="showCodeDetails" class="code-details-body">
            <div class="list-header">
              <span class="list-summary">共 {{ codes.length }} 个兑换码</span>
              <a-button danger :disabled="!sel.length" @click="dc">删除选中 ({{ sel.length }})</a-button>
            </div>
            <a-table
              :columns="cols" :data-source="codes" :loading="l"
              :row-selection="{ selectedRowKeys: sel as any, onChange: onSelChange as any }"
              row-key="id" size="small" :pagination="{ pageSize: 20, showTotal: (t: number)=> `共 ${t} 个` }" :scroll="{ x: 700 }"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key==='c'">
                  <a-typography-text copyable style="font-family:monospace;font-size:12px">{{ record.code }}</a-typography-text>
                </template>
                <template v-else-if="column.key==='h'">{{ fh(record.hours) }}</template>
                <template v-else-if="column.key==='u'">
                  <span :style="{ color: record.usedCount >= record.maxUses ? '#bbb' : undefined }">{{ record.usedCount }}/{{ record.maxUses }}</span>
                </template>
                <template v-else-if="column.key==='at'">{{ new Date(record.createdAt).toLocaleString('zh-CN') }}</template>
              </template>
            </a-table>
          </div>
        </section>

        <a-modal
          v-model:open="showCreateGroup"
          title="创建兑换码分组"
          :footer="null"
          width="620px"
          class="create-group-modal"
        >
          <div class="create-modal-intro">每次提交都会生成一个独立分组，创建后可立即导出，也可稍后在分组列表中导出。</div>

          <div class="create-modal-grid">
            <div class="gen-field full-field">
              <div class="gen-label">配置方式</div>
              <a-radio-group v-model:value="mode" button-style="solid" @change="onModeChange">
                <a-radio-button value="plan">使用套餐</a-radio-button>
                <a-radio-button value="custom">自定义配置</a-radio-button>
              </a-radio-group>
            </div>

            <div v-if="mode==='plan'" class="gen-field full-field">
              <div class="gen-label">选择套餐</div>
              <a-select v-model:value="pid" placeholder="选择要批量生成的套餐" @change="onp as any">
                <a-select-option v-for="p in plans" :key="p.id" :value="p.id">{{ p.name || p.image }} · {{ pd(p) }} · {{ p.memory }}MB</a-select-option>
              </a-select>
            </div>

            <div v-if="mode==='custom'" class="gen-field full-field">
              <div class="gen-label">Docker 镜像</div>
              <a-input v-model:value="img" placeholder="例如: itzg/minecraft-server" />
            </div>

            <div v-if="mode==='custom'" class="gen-field full-field">
              <div class="gen-label">部署节点</div>
              <a-select v-model:value="mdaemon" placeholder="选择部署节点">
                <a-select-option v-for="n in nds" :key="n.uuid" :value="n.uuid">{{ n.remarks || n.ip || n.uuid }}</a-select-option>
              </a-select>
            </div>

            <div class="gen-field">
              <div class="gen-label">时长单位</div>
              <a-select v-model:value="du" :options="DUR" />
            </div>
            <div v-if="du!=='permanent'" class="gen-field">
              <div class="gen-label">时长数值</div>
              <a-input-number v-model:value="dv" :min="1" :max="9999" style="width:100%" />
            </div>
            <div class="gen-field">
              <div class="gen-label">分组码数</div>
              <a-input-number v-model:value="count" :min="1" :max="500" style="width:100%" />
            </div>
            <div class="gen-field">
              <div class="gen-label">每码可用次数</div>
              <a-input-number v-model:value="mx" :min="1" :max="9999" style="width:100%" />
            </div>
            <div class="gen-field full-field redeem-switch-row">
              <div>
                <div class="gen-label">单用户仅兑换一次</div>
                <div class="gen-hint no-margin">开启后，同一个账号不能反复兑换同一个多次码，适合公益码和卡网批量码。</div>
              </div>
              <a-switch v-model:checked="singleUserOnly" />
            </div>
            <div class="duration-preview full-field"><ClockCircleOutlined />最终时长：{{ fh(gh) }}</div>
            <div class="gen-field full-field">
              <div class="gen-label">分组备注</div>
              <a-input v-model:value="nt" placeholder="例如：卡网八月第一批" />
            </div>

            <div v-if="gr" class="gen-ok full-field">
              <div class="gen-ok-top">
                <div>
                  <strong>分组创建成功</strong>
                  <div>{{ gr.batch?.name || `共 ${gr.codes?.length || 1} 个兑换码` }}</div>
                </div>
                <a-button size="small" type="primary" ghost @click="exportGenerated">
                  <template #icon><DownloadOutlined /></template>
                  立即导出
                </a-button>
              </div>
            </div>

            <a-button type="primary" :loading="gl" block class="create-group-button full-field" @click="dg">
              <template #icon><GiftOutlined /></template>
              创建兑换码分组
            </a-button>
          </div>
        </a-modal>

      </div>
    </template>
  </CardPanel>
</template>

<style lang="scss" scoped>
.redeem-root {
  text-align: left;
  min-width: 0;
  container-type: inline-size;
}

.redeem-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding-bottom: 18px;
  margin-bottom: 18px;
  border-bottom: 1px solid var(--border-subtle, var(--card-border-color));
}

.heading-create-button { min-width: 112px; }

.redeem-title {
  color: var(--text-primary);
  font-size: 22px;
  font-weight: 650;
}

.redeem-subtitle,
.section-desc {
  color: var(--text-secondary);
  font-size: 13px;
}

.redeem-stats {
  display: flex;
  gap: 8px;
}

.stat-item {
  min-width: 76px;
  padding: 8px 12px;
  text-align: center;
  background: var(--surface-inner);
  border: 1px solid var(--border-subtle);
  border-radius: 7px;
}

.stat-item strong,
.stat-item span { display: block; }
.stat-item strong { color: var(--text-primary); font-size: 18px; }
.stat-item span { color: var(--text-muted); font-size: 11px; }

.batch-section,
.code-details-section {
  background: var(--surface-inner);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
}

.batch-section { padding: 18px; min-height: 310px; }

.section-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}

.section-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  color: var(--accent-primary);
  background: var(--accent-soft);
  border: 1px solid color-mix(in srgb, var(--accent-primary) 24%, transparent);
  border-radius: 7px;
}

.section-title { color: var(--text-primary); font-size: 15px; font-weight: 650; }
.create-group-button { height: 40px; }

.batch-list {
  display: grid;
  gap: 10px;
}

.batch-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(min-content, 255px);
  gap: 18px;
  align-items: center;
  padding: 14px 15px;
  background: var(--surface-card);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  box-shadow: inset 0 1px rgba(255,255,255,.04);
}

.batch-card:hover { border-color: color-mix(in srgb, var(--accent-primary) 28%, var(--border-subtle)); }
.batch-main { min-width: 0; width: 100%; }
.batch-name { color: var(--text-primary); font-size: 15px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.batch-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 5px; color: var(--text-muted); font-size: 12px; }
.batch-meta span { display: inline-flex; align-items: center; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
.batch-note { margin-top: 6px; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }

.batch-counts { display: flex; gap: 6px; }
.batch-counts > div { min-width: 55px; padding: 6px 8px; text-align: center; background: var(--surface-control); border-radius: 6px; }
.batch-counts strong, .batch-counts span { display: block; }
.batch-counts strong { color: var(--text-primary); font-size: 15px; }
.batch-counts span { color: var(--text-muted); font-size: 10px; }
.batch-export-button { min-width: 108px; }

.batch-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.batch-action-dropdown {
  padding: 4px;
  background: var(--surface-elevated, var(--background-color-white));
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  box-shadow: 0 6px 18px var(--card-shadow-color);
}

.batch-action-dropdown :deep(.ant-btn) {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
}

.batch-delete-hint {
  flex-basis: 100%;
  color: var(--text-muted);
  font-size: 12px;
  text-align: end;
}

.batch-empty-state {
  min-height: 330px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-muted);
  text-align: center;
}
.batch-empty-state > .anticon { font-size: 34px; opacity: .55; }
.batch-empty-state strong { color: var(--text-secondary); font-size: 14px; }

.code-details-section { margin-top: 18px; overflow: hidden; }
.details-toggle {
  width: 100%;
  min-height: 48px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  text-align: start;
  padding: 8px 16px;
  color: var(--text-secondary);
  background: transparent;
  border: 0;
  cursor: pointer;
}
.details-toggle:hover { color: var(--text-primary); background: var(--surface-hover); }
.details-toggle span:first-child { display: inline-flex; gap: 8px; align-items: center; }
.code-details-body { padding: 0 16px 16px; }

.redeem-manage-embedded {
  height: auto !important;
  padding: 0 !important;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

.redeem-manage-embedded :deep(.card-panel-title) {
  margin: 0 0 18px;
  font-size: 20px;
}

.redeem-manage-embedded :deep(.card-panel-content) {
  overflow: visible;
}

.create-modal-intro { margin-bottom: 18px; color: var(--text-secondary); font-size: 13px; }
.create-modal-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
.create-modal-grid .full-field { grid-column: 1 / -1; }
.duration-preview { margin: -2px 0 12px; padding: 8px 10px; color: var(--text-secondary); background: var(--surface-inner); border-radius: 7px; }
.duration-preview .anticon { margin-right: 6px; color: var(--accent-primary); }

.gen-box {
  max-width: 480px;
  margin-bottom: 24px;
}

.gen-title {
  font-weight: 600;
  font-size: 14px;
  color: var(--text-primary, var(--text-color));
  margin-bottom: 14px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-subtle, var(--card-border-color));
}

.gen-field {
  margin-bottom: 12px;
}

.gen-inline {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  flex-wrap: wrap;
}

.gen-label {
  font-size: 13px;
  color: var(--text-secondary, var(--text-color));
  margin-bottom: 5px;
}

.gen-field :deep(.ant-select),
.gen-field :deep(.ant-input) {
  width: 100%;
}

.gen-hint {
  color: var(--text-muted, var(--text-color));
  font-size: 12px;
  margin-left: 8px;
}

.gen-hint.no-margin { margin-left: 0; }

.redeem-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 12px;
  background: var(--surface-inner);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
}

.gen-ok {
  margin-top: 8px;
  padding: 10px 14px;
  color: var(--status-success);
  background: var(--status-success-soft);
  border: 1px solid color-mix(in srgb, var(--status-success) 28%, transparent);
  border-radius: 10px;
  backdrop-filter: saturate(140%) blur(12px);
  -webkit-backdrop-filter: saturate(140%) blur(12px);
  font-size: 13px;
}

.gen-ok-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 4px;
}

.code-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-top: 8px;
  max-height: 160px;
  overflow: auto;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.batch-section {
  margin-bottom: 24px;
}

.list-summary,
.batch-empty {
  color: var(--text-muted, var(--text-color));
  font-size: 12px;
}

.list-title {
  font-weight: 600;
  font-size: 14px;
  color: var(--text-primary, var(--text-color));
}

@media (max-width: 1180px) {
  .batch-section { min-height: 280px; }
}

@media (max-width: 720px) {
  .redeem-heading { align-items: flex-start; flex-direction: column; }
  .redeem-stats { width: 100%; }
  .stat-item { flex: 1; min-width: 0; }
  .batch-card { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .batch-counts { flex-wrap: wrap; }
  .batch-actions { justify-content: flex-start; }
  .batch-export-button { flex: 1 1 auto; }
  .batch-delete-hint { text-align: start; }
  .heading-create-button { width: 100%; }
  .heading-create-button,
  .batch-actions :deep(.ant-btn),
  .batch-action-dropdown :deep(.ant-btn),
  .list-header :deep(.ant-btn),
  .create-group-button { min-height: 44px; }
  .create-modal-grid { grid-template-columns: minmax(0, 1fr); }
}

@container (max-width: 760px) {
  .redeem-heading { flex-direction: column; }
  .redeem-stats { width: 100%; }
  .stat-item { flex: 1; min-width: 0; }
  .batch-card { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .batch-counts { flex-wrap: wrap; }
  .batch-actions { justify-content: flex-start; }
  .batch-export-button { flex: 1 1 auto; }
  .batch-delete-hint { text-align: start; }
  .heading-create-button { width: 100%; }
}
</style>
