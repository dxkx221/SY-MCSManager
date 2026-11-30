<script setup lang="ts">
import { t } from "@/lang/i18n";
import {
  batchCreateRedeemCodes,
  createRedeemCode,
  deleteRedeemBatch,
  deleteRedeemCodes,
  exportRedeemBatch,
  exportRedeemCodes,
  listRedeemBatches,
  listRedeemCodes,
  type RedeemBatchItem,
  type RedeemCodeItem,
  type RedeemPlanItem
} from "@/services/apis/redeem";
import { reportErrorMsg } from "@/tools/validator";
import { toCopy } from "@/tools/copy";
import type { NodeStatus } from "@/types";
import { DownloadOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import { computed, reactive, ref, watch } from "vue";

import DockerDeploymentFields from "./redeem/DockerDeploymentFields.vue";

type ManageTab = "codes" | "batches";
const props = defineProps<{ plans: RedeemPlanItem[]; nodes: NodeStatus[] }>();

const durationUnits = [
  { label: t("REDEEM_ADMIN_HOUR"), value: "hour" },
  { label: t("REDEEM_ADMIN_DAY"), value: "day" },
  { label: t("REDEEM_ADMIN_MONTH"), value: "month" },
  { label: t("REDEEM_ADMIN_YEAR"), value: "year" },
  { label: t("REDEEM_ADMIN_PERMANENT"), value: "permanent" }
];
const hoursByUnit: Record<string, number> = { hour: 1, day: 24, month: 720, year: 8760 };
const permanentHours = 876000;
const formatHours = (hours: number) => {
  if (hours >= permanentHours) return t("REDEEM_ADMIN_PERMANENT");
  for (const [unit, multiplier] of Object.entries(hoursByUnit).reverse()) {
    if (hours % multiplier === 0) {
      const label = durationUnits.find((option) => option.value === unit)?.label;
      return `${hours / multiplier} ${label}`;
    }
  }
  return `${hours} ${t("REDEEM_ADMIN_HOUR")}`;
};

const manageOpen = ref(false);
const manageTab = ref<ManageTab>("codes");
const managePlanId = ref<string>();
const codes = ref<RedeemCodeItem[]>([]);
const batches = ref<RedeemBatchItem[]>([]);
const visibleBatches = computed(() => managePlanId.value
  ? batches.value.filter((batch) => batch.planId === managePlanId.value)
  : batches.value);
const selected = ref<string[]>([]);
const pageSize = 20;
const page = ref(1);
const total = ref(0);
const manageLoading = ref(false);
const exporting = ref<string>();
let manageRequest = 0;

const codeColumns = [
  { title: t("REDEEM_ADMIN_CODE"), key: "code", width: 160 },
  { title: t("REDEEM_ADMIN_PLAN"), dataIndex: "planName" },
  { title: t("REDEEM_ADMIN_DURATION"), key: "hours" },
  { title: t("REDEEM_ADMIN_USES"), key: "uses" },
  { title: t("REDEEM_ADMIN_NOTE"), dataIndex: "note" },
  { title: t("REDEEM_ADMIN_CREATED_BY"), dataIndex: "createdBy" },
  { title: t("REDEEM_ADMIN_CREATED_AT"), key: "createdAt" }
];
const batchColumns = [
  { title: t("REDEEM_ADMIN_PLAN"), dataIndex: "planName" },
  { title: t("REDEEM_ADMIN_DURATION"), dataIndex: "durationLabel" },
  { title: t("REDEEM_ADMIN_COUNT"), dataIndex: "count" },
  { title: t("REDEEM_ADMIN_UNUSED"), dataIndex: "unusedCount" },
  { title: t("REDEEM_ADMIN_USED"), dataIndex: "usedCount" },
  { title: t("REDEEM_ADMIN_NOTE"), dataIndex: "note" },
  { title: t("REDEEM_ADMIN_CREATED_BY"), dataIndex: "createdBy" },
  { title: t("REDEEM_ADMIN_CREATED_AT"), key: "createdAt" },
  { title: t("REDEEM_ADMIN_ACTIONS"), key: "actions" }
];

async function loadManagement() {
  const request = ++manageRequest;
  manageLoading.value = true;
  try {
    if (manageTab.value === "batches") {
      const result = await listRedeemBatches().execute({ forceRequest: true });
      if (request === manageRequest) batches.value = result.value ?? [];
    } else {
      const result = await listRedeemCodes().execute({
        params: { page: page.value, pageSize, planId: managePlanId.value },
        forceRequest: true
      });
      if (request !== manageRequest) return;
      const maxPage = result.value?.maxPage ?? 1;
      if (page.value > maxPage) {
        page.value = maxPage;
        return;
      }
      codes.value = result.value?.data ?? [];
      total.value = result.value?.total ?? 0;
    }
  } catch (error) {
    if (request === manageRequest) reportErrorMsg(error);
  } finally {
    if (request === manageRequest) manageLoading.value = false;
  }
}

watch([manageOpen, manageTab, managePlanId, page], ([open, tab, planId], [wasOpen, lastTab, lastPlanId]) => {
  selected.value = [];
  if (!open || !wasOpen || tab !== lastTab || planId !== lastPlanId) {
    codes.value = [];
    batches.value = [];
  }
  if (open) void loadManagement();
  else {
    ++manageRequest;
    manageLoading.value = false;
  }
});

function openManage(plan?: RedeemPlanItem, tab: ManageTab = "codes") {
  managePlanId.value = plan?.id;
  manageTab.value = tab;
  page.value = 1;
  total.value = 0;
  manageOpen.value = true;
}

function selectCodes(keys: (string | number)[]) {
  selected.value = keys.map(String);
}

function removeCodes() {
  const ids = [...selected.value];
  if (!ids.length) return;
  Modal.confirm({
    title: t("REDEEM_ADMIN_DELETE_CODES"),
    content: t("TXT_CODE_REDEEM_ADMIN_DELETE_COUNT", { count: ids.length }),
    okType: "danger",
    async onOk() {
      try {
        await deleteRedeemCodes().execute({ data: ids, forceRequest: true });
        selected.value = [];
        message.success(t("REDEEM_ADMIN_DELETED"));
        if (manageOpen.value) await loadManagement();
      } catch (error) {
        reportErrorMsg(error);
      }
    }
  });
}

async function exportUnused(batch?: RedeemBatchItem) {
  if (exporting.value !== undefined) return;
  exporting.value = batch?.id ?? "";
  try {
    if (batch) await exportRedeemBatch(batch);
    else await exportRedeemCodes(managePlanId.value);
  } catch (error) {
    reportErrorMsg(error);
  } finally {
    exporting.value = undefined;
  }
}

function removeBatch(batch: RedeemBatchItem) {
  Modal.confirm({
    title: t("REDEEM_ADMIN_DELETE_BATCH"),
    content: t("TXT_CODE_REDEEM_ADMIN_DELETE_COUNT", { count: batch.count }),
    okType: "danger",
    async onOk() {
      try {
        await deleteRedeemBatch(batch.id)().execute({ forceRequest: true });
        message.success(t("REDEEM_ADMIN_DELETED"));
        if (manageOpen.value) await loadManagement();
      } catch (error) {
        reportErrorMsg(error);
      }
    }
  });
}

const generateOpen = ref(false);
const generateLoading = ref(false);
const generatePlan = ref<RedeemPlanItem>();
const generated = ref<{ codes: string[]; batch: RedeemBatchItem }>();
const form = reactive({
  durationUnit: "hour",
  durationValue: 24,
  count: 1,
  maxUses: 1,
  singleUserOnly: true,
  note: "",
  image: "",
  daemonId: ""
});
const hours = computed(() => form.durationUnit === "permanent"
  ? permanentHours
  : form.durationValue * (hoursByUnit[form.durationUnit] ?? 1));

function openGenerate(plan?: RedeemPlanItem) {
  generatePlan.value = plan;
  Object.assign(form, {
    durationUnit: plan?.durationUnit || "hour",
    durationValue: plan?.durationValue || 24,
    count: 1,
    maxUses: 1,
    singleUserOnly: true,
    note: plan?.note ?? "",
    image: "",
    daemonId: ""
  });
  generated.value = undefined;
  generateOpen.value = true;
}

defineExpose({ openGenerate, openManage });

async function submitCodes() {
  if (generateLoading.value || generated.value) return;
  const plan = generatePlan.value;
  const daemonId = plan?.daemonId ?? form.daemonId.trim();
  const image = form.image.trim();
  if (!plan && !image) return message.warning(t("REDEEM_ADMIN_IMAGE_REQUIRED"));
  if (!daemonId) return message.warning(t("REDEEM_ADMIN_NODE_REQUIRED"));
  if (!Number.isInteger(form.count) || form.count < 1 || form.count > 500) {
    return message.warning(t("REDEEM_ADMIN_COUNT_INVALID"));
  }
  if (!Number.isInteger(form.maxUses) || form.maxUses < 1 || form.maxUses > 9999) {
    return message.warning(t("REDEEM_ADMIN_USES_INVALID"));
  }
  if (!Number.isFinite(hours.value) || hours.value <= 0) {
    return message.warning(t("REDEEM_ADMIN_DURATION_INVALID"));
  }

  const data = {
    hours: hours.value,
    maxUses: form.maxUses,
    singleUserOnly: form.singleUserOnly,
    note: form.note,
    planId: plan?.id,
    config: plan ? "{}" : JSON.stringify({
      config: { nickname: image, type: "docker", docker: { image, memorySwap: 0, memorySwappiness: 0 } },
      daemonId,
      productId: 1
    })
  };
  generateLoading.value = true;
  try {
    if (form.count === 1) {
      const result = (await createRedeemCode().execute({ data, forceRequest: true })).value;
      if (result) generated.value = { codes: [result.code], batch: result.batch };
    } else {
      generated.value = (await batchCreateRedeemCodes().execute({
        data: { ...data, count: form.count },
        forceRequest: true
      })).value;
    }
    if (manageOpen.value) await loadManagement();
  } catch (error) {
    reportErrorMsg(error);
  } finally {
    generateLoading.value = false;
  }
}
</script>

<template>
  <a-modal
    v-model:open="manageOpen"
    :title="t('REDEEM_ADMIN_MANAGE_CODES')"
    :footer="null"
    width="1000px"
  >
    <div class="redeem-toolbar">
      <a-select
        v-model:value="managePlanId"
        :placeholder="t('REDEEM_ADMIN_ALL_PLANS')"
        :options="props.plans.map((plan) => ({ label: plan.name || plan.image, value: plan.id }))"
        allow-clear
        class="redeem-plan-filter"
        @change="page = 1"
      />
      <a-button :loading="exporting === ''" :disabled="Boolean(exporting)" @click="exportUnused()">
        <template #icon><DownloadOutlined /></template>
        {{ t("REDEEM_ADMIN_EXPORT_UNUSED") }}
      </a-button>
      <a-button v-if="!managePlanId" type="primary" @click="openGenerate()">
        {{ t("REDEEM_ADMIN_GENERATE_CUSTOM") }}
      </a-button>
    </div>
    <a-tabs v-model:active-key="manageTab">
      <a-tab-pane key="codes" :tab="t('REDEEM_ADMIN_VIEW_CODES')">
        <a-button class="redeem-delete-selected" danger :disabled="!selected.length" @click="removeCodes">
          {{ t("REDEEM_ADMIN_DELETE_CODES") }}
        </a-button>
        <a-table
          :columns="codeColumns"
          :data-source="codes"
          :loading="manageLoading"
          :row-selection="{ selectedRowKeys: selected, onChange: selectCodes }"
          :pagination="false"
          :scroll="{ x: 780 }"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <a-typography-text v-if="column.key === 'code'" copyable>{{ record.code }}</a-typography-text>
            <template v-else-if="column.key === 'hours'">{{ formatHours(record.hours) }}</template>
            <template v-else-if="column.key === 'uses'">{{ record.usedCount }}/{{ record.maxUses }}</template>
            <template v-else-if="column.key === 'createdAt'">{{ new Date(record.createdAt).toLocaleString() }}</template>
          </template>
        </a-table>
        <a-pagination
          v-if="total > pageSize"
          v-model:current="page"
          :page-size="pageSize"
          :total="total"
          :show-size-changer="false"
          class="redeem-pagination"
        />
      </a-tab-pane>
      <a-tab-pane key="batches" :tab="t('REDEEM_ADMIN_BATCHES')">
        <a-table
          :columns="batchColumns"
          :data-source="visibleBatches"
          :loading="manageLoading"
          :scroll="{ x: 900 }"
          :pagination="{ pageSize: 20, showSizeChanger: false }"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'createdAt'">{{ new Date(record.createdAt).toLocaleString() }}</template>
            <a-space v-else-if="column.key === 'actions'" wrap>
              <a-button
                :loading="exporting === record.id"
                :disabled="!record.unusedCount || (exporting !== undefined && exporting !== record.id)"
                @click="exportUnused(record as RedeemBatchItem)"
              >
                {{ t("REDEEM_ADMIN_EXPORT_BATCH") }}
              </a-button>
              <a-button
                v-if="record.id !== 'legacy' && !record.usedCount"
                danger
                @click="removeBatch(record as RedeemBatchItem)"
              >
                {{ t("REDEEM_ADMIN_DELETE_BATCH") }}
              </a-button>
            </a-space>
          </template>
        </a-table>
      </a-tab-pane>
    </a-tabs>
  </a-modal>

  <a-modal
    v-model:open="generateOpen"
    :title="generatePlan
      ? t('TXT_CODE_REDEEM_ADMIN_GENERATE_FOR', { name: generatePlan.name || generatePlan.image })
      : t('REDEEM_ADMIN_GENERATE_CUSTOM')"
    :closable="!generateLoading"
    :mask-closable="false"
    :keyboard="!generateLoading"
    :confirm-loading="generateLoading"
    :ok-text="generated ? t('REDEEM_ADMIN_DONE') : t('REDEEM_ADMIN_GENERATE')"
    :cancel-button-props="{ disabled: generateLoading }"
    @ok="generated ? (generateOpen = false) : submitCodes()"
  >
    <div v-if="generated">
      <div class="redeem-toolbar">
        <strong>{{ t("TXT_CODE_REDEEM_ADMIN_GENERATED", { count: generated.codes.length }) }}</strong>
        <a-button @click="toCopy(generated.codes.join('\n'))">{{ t("REDEEM_ADMIN_COPY_ALL") }}</a-button>
        <a-button
          :loading="exporting === generated.batch.id"
          :disabled="exporting !== undefined && exporting !== generated.batch.id"
          @click="exportUnused(generated.batch)"
        >{{ t("REDEEM_ADMIN_EXPORT_BATCH") }}</a-button>
      </div>
      <div class="redeem-results">
        <a-typography-text v-for="code in generated.codes" :key="code" copyable>{{ code }}</a-typography-text>
      </div>
    </div>
    <a-form v-else layout="vertical" :model="form" :disabled="generateLoading" class="redeem-form">
      <div v-if="generateOpen && !generatePlan" class="redeem-full-width">
        <DockerDeploymentFields
          v-model:daemon-id="form.daemonId"
          v-model:image="form.image"
          :nodes="props.nodes"
        />
      </div>
      <a-form-item :label="t('REDEEM_ADMIN_DURATION_UNIT')" name="durationUnit">
        <a-select v-model:value="form.durationUnit" :options="durationUnits" />
      </a-form-item>
      <a-form-item v-if="form.durationUnit !== 'permanent'" :label="t('REDEEM_ADMIN_DURATION_VALUE')" name="durationValue">
        <a-input-number v-model:value="form.durationValue" :min="1" :max="9999" />
      </a-form-item>
      <a-form-item :label="t('REDEEM_ADMIN_COUNT')" name="count">
        <a-input-number v-model:value="form.count" :min="1" :max="500" :precision="0" />
      </a-form-item>
      <a-form-item :label="t('REDEEM_ADMIN_MAX_USES')" name="maxUses">
        <a-input-number v-model:value="form.maxUses" :min="1" :max="9999" :precision="0" />
      </a-form-item>
      <a-form-item :label="t('REDEEM_ADMIN_SINGLE_USER')" name="singleUserOnly" class="redeem-full-width">
        <a-switch v-model:checked="form.singleUserOnly" :aria-label="t('REDEEM_ADMIN_SINGLE_USER')" />
      </a-form-item>
      <a-form-item :label="t('REDEEM_ADMIN_NOTE')" name="note" class="redeem-full-width">
        <a-input v-model:value="form.note" />
      </a-form-item>
    </a-form>
  </a-modal>
</template>

<style scoped lang="scss">
.redeem-toolbar,
.redeem-results {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.redeem-plan-filter { width: min(100%, 200px); }
.redeem-delete-selected { margin-bottom: 12px; }
.redeem-pagination { margin-top: 12px; }
.redeem-results { margin-top: 12px; max-height: 240px; overflow: auto; }

.redeem-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 12px;
}

.redeem-form :deep(.ant-input-number) { width: 100%; }
.redeem-full-width { grid-column: 1 / -1; }

@media (max-width: 575px) {
  .redeem-toolbar :deep(.ant-btn),
  .redeem-delete-selected { min-height: 44px; }
}
</style>
