<script setup lang="ts">
import { useDockerEnvEditDialog, usePortEditDialog, useVolumeEditDialog } from "@/components/fc";
import { dockerPortsArray } from "@/tools/common";
import type { LayoutCard, NodeStatus } from "@/types";
import {
  listRedeemPlans,
  createRedeemPlan,
  updateRedeemPlan,
  deleteRedeemPlans,
  rotatePlanSupplyApiToken,
  disablePlanSupplyApi,
  type RedeemPlanItem
} from "@/services/apis/redeem";
import { remoteNodeList } from "@/services/apis";
import { message, Modal } from "ant-design-vue";
import { reportErrorMsg } from "@/tools/validator";
import { computed, onMounted, ref, type ComponentPublicInstance } from "vue";
import { ApiOutlined, DeleteOutlined, DownOutlined, EditOutlined } from "@ant-design/icons-vue";
import { t } from "@/lang/i18n";
import { useScreen } from "@/hooks/useScreen";
import RedeemCodeManageCard from "./RedeemCodeManageCard.vue";
import DockerDeploymentFields from "./redeem/DockerDeploymentFields.vue";

const props = defineProps<{
  card: LayoutCard;
  embedded?: boolean;
  initialRedeemTab?: "codes" | "batches";
}>()

const { isPhone } = useScreen();

// ─── 套餐列表 ───
const plans = ref<RedeemPlanItem[]>([]);
const planNodes = ref<NodeStatus[]>([]);
const plansLoading = ref(false);
const redeemManager = ref<InstanceType<typeof RedeemCodeManageCard>>();
const openPlanActions = ref<string>();
let planActionTrigger: HTMLElement | null = null;

const setPlanActionsOpen = (id: string, open: boolean) => {
  if (open) openPlanActions.value = id;
  else if (openPlanActions.value === id) openPlanActions.value = undefined;
};

const focusPlanActions = (button: Element | ComponentPublicInstance | null) => {
  const element = button instanceof HTMLElement ? button : (button as ComponentPublicInstance | null)?.$el;
  if (element instanceof HTMLElement) {
    requestAnimationFrame(() => element.isConnected && element.focus());
  }
};

const closePlanActions = () => {
  openPlanActions.value = undefined;
  planActionTrigger?.focus();
};

const showPlanForm = ref(false);
const activePlanGroup = ref("basic");
const planSaving = ref(false);
const editingPlan = ref<RedeemPlanItem | null>(null);
const showSupplySettings = ref(false);
const supplyPlan = ref<RedeemPlanItem | null>(null);
const supplyToken = ref("");
const supplyTokenLoading = ref(false);
const supplyDurationSaving = ref(false);
const supplyDurationUnit = ref("");
const supplyDurationValue = ref(1);

const supplyDurationOptions = [
  { label: t("PLAN_SUPPLY_API_DURATION_INHERIT"), value: "" },
  { label: t("PLAN_SUPPLY_API_DURATION_HOUR"), value: "hour" },
  { label: t("PLAN_SUPPLY_API_DURATION_DAY"), value: "day" },
  { label: t("PLAN_SUPPLY_API_DURATION_MONTH"), value: "month" },
  { label: t("PLAN_SUPPLY_API_DURATION_YEAR"), value: "year" },
  { label: t("PLAN_SUPPLY_API_DURATION_PERMANENT"), value: "permanent" }
];

const syncSupplyDuration = (plan: RedeemPlanItem | null) => {
  supplyDurationUnit.value = plan?.supplyDurationUnit || "";
  supplyDurationValue.value = plan?.supplyDurationValue && plan.supplyDurationValue > 0
    ? plan.supplyDurationValue
    : 1;
};

const handleSaveSupplyDuration = async () => {
  if (!supplyPlan.value) return;
  const unit = supplyDurationUnit.value;
  const value = unit && unit !== "permanent" ? Number(supplyDurationValue.value) : 0;
  if (unit && unit !== "permanent" && (!Number.isInteger(value) || value < 1)) {
    message.warning(t("REDEEM_ADMIN_DURATION_INVALID"));
    return;
  }
  supplyDurationSaving.value = true;
  try {
    await updateRedeemPlan().execute({
      data: {
        id: supplyPlan.value.id,
        supplyDurationUnit: unit,
        supplyDurationValue: value
      },
      forceRequest: true
    });
    supplyPlan.value.supplyDurationUnit = unit;
    supplyPlan.value.supplyDurationValue = value;
    message.success(t("PLAN_SUPPLY_API_DURATION_SAVED"));
    await loadData();
  } catch (err: any) {
    reportErrorMsg(err);
  } finally {
    supplyDurationSaving.value = false;
  }
};
const supplyApiEndpoint = computed(() => supplyPlan.value
  ? window.location.origin + "/api/redeem/supply/" + encodeURIComponent(supplyPlan.value.id)
  : "");

const defaultPlanForm = () => ({
  name: "",
  productId: 1, daemonId: "", image: "",
  memory: 0, cpu: 0,
  networkMode: "bridge",
  portsEnabled: false, ports: "", extraVolumes: "",
  envEnabled: false, env: "",
  startupCmd: "", stopCmd: "", cwd: "", maxSpace: 0,
  namePrefix: "", nameSuffixType: "userhash", nameSuffixValue: "",
  note: ""
});

const planForm = ref(defaultPlanForm());
const configLines = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const portEntries = computed(() => configLines(planForm.value.ports));
const envEntries = computed(() => configLines(planForm.value.env));
const volumeEntries = computed(() => configLines(planForm.value.extraVolumes));

const suffixTypes = [
  { label: "用户哈希 (6位)", value: "userhash" },
  { label: "用户名", value: "username" },
  { label: "数字递增", value: "increment" },
  { label: "自定义文本", value: "custom" },
  { label: "随机小写字母 (6位)", value: "random" }
];

// Columns wrap/truncate inside the card: the table must fill the available width
// instead of growing to its content and forcing a horizontal scrollbar.
const planColumns = computed(() => [
  { title: t("PLAN_COLUMN_NAME"), key: "name", dataIndex: "name", ellipsis: true },
  { title: t("PLAN_COLUMN_IMAGE"), key: "image", dataIndex: "image", ellipsis: true },
  { title: t("PLAN_COLUMN_ACTIONS"), key: "actions", width: 240, align: "right" as const }
]);

const loadData = async () => {
  plansLoading.value = true;
  try {
    const planRes = await listRedeemPlans().execute({ forceRequest: true });
    // A non-array response (for example the single plan returned by a PUT) would make
    // the table render one empty row, so only accept lists here.
    plans.value = Array.isArray(planRes.value) ? planRes.value : [];
  } catch (err: any) {
    plans.value = [];
    reportErrorMsg(err);
  } finally {
    plansLoading.value = false;
  }

  try {
    const nodeRes = await remoteNodeList().execute();
    planNodes.value = nodeRes.value ?? [];
  } catch {
    // 节点列表只影响套餐编辑时选择节点，不应拖空服务器上的全局套餐列表。
    planNodes.value = [];
  }
};

const openNewPlan = () => {
  activePlanGroup.value = "basic";
  editingPlan.value = null;
  planForm.value = { ...defaultPlanForm() };
  showPlanForm.value = true;
};

const openEditPlan = (plan: RedeemPlanItem) => {
  activePlanGroup.value = "basic";
  editingPlan.value = plan;
  planForm.value = {
    name: plan.name || "",
    productId: plan.productId || 1,
    daemonId: plan.daemonId || "",
    image: plan.image || "",
    memory: plan.memory || 0,
    cpu: plan.cpu || 0,
    networkMode: plan.networkMode || "bridge",
    portsEnabled: !!plan.portsEnabled,
    ports: plan.ports || "",
    extraVolumes: Array.isArray(plan.extraVolumes) ? plan.extraVolumes.join("\n") : "",
    envEnabled: !!plan.envEnabled,
    env: plan.env || "",
    startupCmd: plan.startupCmd || "",
    stopCmd: plan.stopCmd || "",
    cwd: plan.cwd || "",
    maxSpace: plan.maxSpace || 0,
    namePrefix: plan.namePrefix || "",
    nameSuffixType: plan.nameSuffixType || "userhash",
    nameSuffixValue: plan.nameSuffixValue || "",
    note: plan.note || ""
  };
  showPlanForm.value = true;
};

async function editPorts() {
  const draft = planForm.value;
  const entries = dockerPortsArray(portEntries.value).map((port) => ({ ...port, protocol: port.protocol || "tcp" }));
  const result = await usePortEditDialog(entries);
  draft.ports = result.map(({ host, container, protocol }) => `${host}:${container}/${protocol}`).join("\n");
}

async function editEnv() {
  const draft = planForm.value;
  const entries = envEntries.value.map((line) => {
    const [label, ...value] = line.split("=");
    return { label, value: value.join("=") };
  });
  const result = await useDockerEnvEditDialog(entries);
  draft.env = result.map(({ label, value }) => `${label}=${value}`).join("\n");
}

async function editVolumes() {
  const draft = planForm.value;
  const entries = volumeEntries.value.map((line) => {
    const [host, container = ""] = line.split("|");
    return { host, container };
  });
  const result = await useVolumeEditDialog(entries);
  draft.extraVolumes = result.map(({ host, container }) => `${host}|${container}`).join("\n");
}

const parseExtraVolumes = (raw: string): string[] | null => {
  const entries = configLines(raw);
  if (entries.length > 20 || entries.some((entry) => {
    const paths = entry.split("|").map((part) => part.trim());
    return paths.length !== 2 || !paths[0] || !paths[1];
  })) {
    message.warning("挂载目录请按“主机路径|容器路径”填写，每行一条，最多 20 条");
    return null;
  }
  return entries.map((entry) => entry.split("|").map((part) => part.trim()).join("|"));
};

const openSupplySettings = (plan: RedeemPlanItem) => {
  supplyPlan.value = plan;
  supplyToken.value = "";
  syncSupplyDuration(plan);
  showSupplySettings.value = true;
};

const closeSupplySettings = () => {
  showSupplySettings.value = false;
  supplyToken.value = "";
};

const createOrRotateSupplyToken = async () => {
  if (!supplyPlan.value) return;
  supplyTokenLoading.value = true;
  try {
    const result = await rotatePlanSupplyApiToken().execute({ data: { id: supplyPlan.value.id } });
    const token = result.value?.token;
    if (!token) {
      message.error(t("PLAN_SUPPLY_API_TOKEN_RESPONSE_ERROR"));
      return;
    }
    supplyToken.value = token;
    supplyPlan.value.supplyApiEnabled = true;
    message.success(t("PLAN_SUPPLY_API_ENABLED_SUCCESS"));
  } catch (err: any) {
    reportErrorMsg(err);
  } finally {
    supplyTokenLoading.value = false;
  }
};

const handleGenerateSupplyToken = () => {
  if (!supplyPlan.value) return;
  if (supplyPlan.value.supplyApiEnabled) {
    Modal.confirm({
      title: t("PLAN_SUPPLY_API_ROTATE_CONFIRM_TITLE"),
      content: t("PLAN_SUPPLY_API_ROTATE_CONFIRM_CONTENT"),
      okType: "danger",
      onOk: createOrRotateSupplyToken
    });
    return;
  }
  void createOrRotateSupplyToken();
};

const handleDisableSupplyApi = () => {
  if (!supplyPlan.value) return;
  Modal.confirm({
    title: t("PLAN_SUPPLY_API_DISABLE_CONFIRM_TITLE"),
    content: t("PLAN_SUPPLY_API_DISABLE_CONFIRM_CONTENT"),
    okType: "danger",
    onOk: async () => {
      supplyTokenLoading.value = true;
      try {
        await disablePlanSupplyApi().execute({ data: { id: supplyPlan.value!.id } });
        supplyPlan.value!.supplyApiEnabled = false;
        supplyToken.value = "";
        message.success(t("PLAN_SUPPLY_API_DISABLED_SUCCESS"));
      } catch (err: any) {
        reportErrorMsg(err);
      } finally {
        supplyTokenLoading.value = false;
      }
    }
  });
};

const copySupplyToken = async () => {
  if (!supplyToken.value) return;
  try {
    await navigator.clipboard.writeText(supplyToken.value);
    message.success(t("PLAN_SUPPLY_API_COPIED"));
  } catch {
    message.warning(t("PLAN_SUPPLY_API_COPY_MANUAL"));
  }
};
const handleSavePlan = async () => {
  if (planSaving.value) return;
  if (!planForm.value.name.trim()) {
    planForm.value.name = planForm.value.image.trim() || "Docker 套餐";
  }
  if (!planForm.value.image.trim()) {
    activePlanGroup.value = "docker";
    message.warning(t("REDEEM_ADMIN_IMAGE_REQUIRED"));
    return;
  }
  if (!planForm.value.daemonId.trim()) {
    activePlanGroup.value = "docker";
    message.warning(t("REDEEM_ADMIN_NODE_REQUIRED"));
    return;
  }
  if (!planForm.value.networkMode.trim()) {
    activePlanGroup.value = "docker";
    message.warning(t("PLAN_NETWORK_MODE_REQUIRED"));
    return;
  }
  planForm.value.productId = planForm.value.productId || 1;
  const extraVolumes = parseExtraVolumes(planForm.value.extraVolumes);
  if (extraVolumes === null) {
    activePlanGroup.value = "docker";
    return;
  }
  const planData = {
    ...planForm.value,
    daemonId: planForm.value.daemonId.trim(),
    image: planForm.value.image.trim(),
    networkMode: planForm.value.networkMode.trim(),
    extraVolumes
  };
  planSaving.value = true;
  try {
    if (editingPlan.value) {
      await updateRedeemPlan().execute({ data: { id: editingPlan.value.id, ...planData }, forceRequest: true });
      message.success("套餐已更新");
    } else {
      await createRedeemPlan().execute({ data: planData, forceRequest: true });
      message.success("套餐已创建");
    }
    showPlanForm.value = false;
    await loadData();
  } catch (err: any) { reportErrorMsg(err); }
  finally { planSaving.value = false; }
};

const handleDeletePlan = async (id: string) => {
  Modal.confirm({
    title: "确定删除",
    content: "删除套餐后，已生成的兑换码不受影响，但不能再选择此套餐生成新兑换码。确定删除吗？",
    okText: "删除",
    okType: "danger",
    cancelText: "取消",
    onOk: async () => {
      try {
        await deleteRedeemPlans().execute({ data: [id], forceRequest: true });
        message.success("已删除");
        await loadData();
      } catch (err: any) { reportErrorMsg(err); }
    }
  });
};

onMounted(() => {
  void loadData();
  const initialTab = props.initialRedeemTab;
  if (initialTab) redeemManager.value?.openManage(undefined, initialTab);
});
</script>

<template>
  <CardPanel :class="{ 'plan-manage-embedded': embedded }" :padding="!embedded" :full-height="!embedded">
    <template v-if="!embedded" #title>{{ card.title || t("REDEEM_ADMIN_TITLE") }}</template>
    <template #body>
      <div class="plan-manage-card">
        <div class="plan-toolbar">
          <a-button class="plan-create-button" @click="redeemManager?.openManage()">
            {{ t("REDEEM_ADMIN_ALL_CODES") }}
          </a-button>
          <a-button type="primary" class="plan-create-button" @click="openNewPlan">
            {{ t("REDEEM_ADMIN_NEW_PLAN") }}
          </a-button>
        </div>

        <a-table
          :scroll="isPhone ? { x: 720 } : undefined"
          :columns="planColumns"
          :data-source="plans"
          :loading="plansLoading"
          :pagination="{
            pageSize: 20,
            hideOnSinglePage: false,
            showSizeChanger: false,
            size: isPhone ? 'small' : 'default'
          }"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'actions'">
              <div class="plan-row-actions">
                <a-button type="primary" ghost @click="redeemManager?.openGenerate(record as RedeemPlanItem)">
                  {{ t("REDEEM_ADMIN_GENERATE") }}
                </a-button>
                <a-dropdown
                  :open="openPlanActions === record.id"
                  :trigger="['click']"
                  placement="bottomRight"
                  @open-change="setPlanActionsOpen(record.id, $event)"
                >
                  <a-button
                    :aria-expanded="openPlanActions === record.id"
                    @click="planActionTrigger = $event.currentTarget as HTMLElement"
                  >
                    {{ t("NAV_MORE_ACTIONS") }} <DownOutlined aria-hidden="true" />
                  </a-button>
                  <template #overlay>
                    <div class="plan-action-dropdown" @keydown.esc.stop.prevent="closePlanActions">
                      <a-button
                        v-if="openPlanActions === record.id"
                        :ref="focusPlanActions"
                        type="text"
                        block
                        @click="closePlanActions(); redeemManager?.openManage(record as RedeemPlanItem)"
                      >
                        {{ t("REDEEM_ADMIN_MANAGE_CODES") }}
                      </a-button>
                      <a-button
                        type="text"
                        block
                        @click="closePlanActions(); openEditPlan(record as RedeemPlanItem)"
                      >
                        <template #icon><EditOutlined /></template>
                        {{ t("TXT_CODE_EDIT") }}
                      </a-button>
                      <a-button
                        type="text"
                        block
                        @click="closePlanActions(); openSupplySettings(record as RedeemPlanItem)"
                      >
                        <template #icon><ApiOutlined /></template>
                        {{ t("PLAN_SUPPLY_API") }}
                      </a-button>
                      <a-button type="text" danger block @click="closePlanActions(); handleDeletePlan(record.id)">
                        <template #icon><DeleteOutlined /></template>
                        {{ t("TXT_CODE_6f2c1806") }}
                      </a-button>
                    </div>
                  </template>
                </a-dropdown>
              </div>
            </template>
          </template>
        </a-table>

        <RedeemCodeManageCard ref="redeemManager" :plans="plans" :nodes="planNodes" />

        <!-- 套餐表单弹窗 -->
        <a-modal
          v-model:open="showPlanForm"
          :title="editingPlan ? t('REDEEM_PLAN_EDIT') : t('REDEEM_ADMIN_NEW_PLAN')"
          :confirm-loading="planSaving"
          :closable="!planSaving"
          :keyboard="!planSaving"
          :mask-closable="false"
          :cancel-button-props="{ disabled: planSaving }"
          @ok="handleSavePlan"
          width="720px"
        >
          <a-form :model="planForm" layout="vertical">
            <a-tabs v-model:active-key="activePlanGroup" :destroy-inactive-tab-pane="true">
              <a-tab-pane key="basic" :tab="t('REDEEM_PLAN_GROUP_BASIC')">
                <a-form-item :label="t('REDEEM_PLAN_NAME')">
                  <a-input v-model:value="planForm.name" :placeholder="t('REDEEM_PLAN_NAME_PLACEHOLDER')" />
                </a-form-item>
                <a-form-item :label="t('REDEEM_ADMIN_NOTE')">
                  <a-input v-model:value="planForm.note" />
                </a-form-item>
                <a-row :gutter="16">
                  <a-col :xs="24" :sm="8">
                    <a-form-item label="内存 (MB)">
                      <a-input-number v-model:value="planForm.memory" :min="0" :step="256" style="width: 100%" placeholder="例如 2048" />
                    </a-form-item>
                  </a-col>
                  <a-col :xs="24" :sm="8">
                    <a-form-item label="CPU">
                      <a-input-number v-model:value="planForm.cpu" :min="0" :max="100" style="width: 100%" placeholder="例如 2" />
                    </a-form-item>
                  </a-col>
                  <a-col :xs="24" :sm="8">
                    <a-form-item label="磁盘上限 (MB)">
                      <a-input-number v-model:value="planForm.maxSpace" :min="0" :step="1024" style="width: 100%" placeholder="0=不限制" />
                    </a-form-item>
                  </a-col>
                </a-row>
              </a-tab-pane>
              <a-tab-pane key="docker" :tab="t('REDEEM_PLAN_GROUP_DOCKER')">
                <DockerDeploymentFields
                  v-if="showPlanForm"
                  v-model:daemon-id="planForm.daemonId"
                  v-model:image="planForm.image"
                  v-model:network-mode="planForm.networkMode"
                  :nodes="planNodes"
                />

                <a-form-item :label="t('TXT_CODE_8c17acf8')">
                  <a-space wrap>
                    <a-switch v-model:checked="planForm.portsEnabled" :aria-label="t('TXT_CODE_8c17acf8')" />
                    <a-button :disabled="!planForm.portsEnabled" @click="editPorts">
                      {{ t("TXT_CODE_EDIT") }}
                    </a-button>
                    <a-tag v-for="(entry, index) in portEntries" :key="index">{{ entry }}</a-tag>
                  </a-space>
                </a-form-item>

                <a-form-item :label="t('TXT_CODE_90a9d317')">
                  <a-space wrap>
                    <a-switch v-model:checked="planForm.envEnabled" :aria-label="t('TXT_CODE_90a9d317')" />
                    <a-button :disabled="!planForm.envEnabled" @click="editEnv">
                      {{ t("TXT_CODE_EDIT") }}
                    </a-button>
                    <a-tag v-for="(entry, index) in envEntries" :key="index">{{ entry }}</a-tag>
                  </a-space>
                </a-form-item>

                <a-form-item :label="t('TXT_CODE_820ebc92')">
                  <a-space wrap>
                    <a-button @click="editVolumes">{{ t("TXT_CODE_EDIT") }}</a-button>
                    <a-tag v-for="(entry, index) in volumeEntries" :key="index">{{ entry }}</a-tag>
                  </a-space>
                </a-form-item>
              </a-tab-pane>
              <a-tab-pane key="runtime" :tab="t('REDEEM_PLAN_GROUP_RUNTIME')">
                <a-form-item label="自定义启动命令">
                  <a-input v-model:value="planForm.startupCmd" placeholder="留空使用镜像默认命令" />
                </a-form-item>
                <a-form-item label="停止命令">
                  <a-input v-model:value="planForm.stopCmd" placeholder="留空使用镜像默认" />
                </a-form-item>
                <a-form-item label="工作目录">
                  <a-input v-model:value="planForm.cwd" placeholder="容器内工作目录" />
                </a-form-item>
              </a-tab-pane>
              <a-tab-pane key="naming" :tab="t('REDEEM_PLAN_GROUP_NAMING')">
                <a-row :gutter="16">
                  <a-col :xs="24" :sm="12">
                    <a-form-item label="名称前缀">
                      <a-input v-model:value="planForm.namePrefix" placeholder="例如：MC-" />
                    </a-form-item>
                  </a-col>
                  <a-col :xs="24" :sm="12">
                    <a-form-item label="后缀类型">
                      <a-select v-model:value="planForm.nameSuffixType" :options="suffixTypes" />
                    </a-form-item>
                  </a-col>
                </a-row>
                <a-form-item v-if="planForm.nameSuffixType === 'custom'" label="自定义后缀文本">
                  <a-input v-model:value="planForm.nameSuffixValue" placeholder="输入自定义后缀" />
                </a-form-item>
                <a-typography-paragraph type="secondary" style="font-size: 12px;">
                  预览：<strong>{{ planForm.namePrefix || '无前缀' }} + {{ suffixTypes.find(s=>s.value===planForm.nameSuffixType)?.label || planForm.nameSuffixType }}</strong>
                  — 下次兑换时生效
                </a-typography-paragraph>
              </a-tab-pane>
            </a-tabs>
          </a-form>
        </a-modal>

        <a-modal
          v-model:visible="showSupplySettings"
          :title="t('PLAN_SUPPLY_API_TITLE')"
          :footer="null"
          @cancel="closeSupplySettings"
        >
          <a-alert
            type="info"
            show-icon
            :message="t('PLAN_SUPPLY_API_NEW_CODES_INFO')"
            style="margin-bottom: 16px"
          />
          <a-form layout="vertical">
            <a-form-item :label="t('PLAN_SUPPLY_API_ENDPOINT')">
              <a-typography-text code class="supply-api-endpoint">{{ supplyApiEndpoint }}?count=100&days=30</a-typography-text>
              <a-typography-text type="secondary">{{ t("PLAN_SUPPLY_API_COUNT_HINT") }}</a-typography-text>
              <a-typography-text type="secondary">{{ t("PLAN_SUPPLY_API_DURATION_HINT") }}</a-typography-text>
            </a-form-item>
            <a-form-item :label="t('PLAN_SUPPLY_API_AUTH')">
              <a-typography-text code>{{ t("PLAN_SUPPLY_API_AUTH_HEADER") }}</a-typography-text>
            </a-form-item>
            <a-form-item v-if="supplyToken" :label="t('PLAN_SUPPLY_API_TOKEN_ONCE')">
              <div class="supply-token-row">
                <a-input :value="supplyToken" readonly />
                <a-button @click="copySupplyToken">{{ t("PLAN_SUPPLY_API_COPY") }}</a-button>
              </div>
            </a-form-item>
            <a-form-item :label="t('PLAN_SUPPLY_API_DURATION_TITLE')">
              <a-space wrap>
                <a-select
                  v-model:value="supplyDurationUnit"
                  :options="supplyDurationOptions"
                  style="min-width: 160px"
                />
                <a-input-number
                  v-if="supplyDurationUnit && supplyDurationUnit !== 'permanent'"
                  v-model:value="supplyDurationValue"
                  :min="1"
                  :max="100000"
                  :precision="0"
                  style="width: 120px"
                />
                <a-button type="primary" ghost :loading="supplyDurationSaving" @click="handleSaveSupplyDuration">
                  {{ t("PLAN_SUPPLY_API_DURATION_SAVE") }}
                </a-button>
              </a-space>
              <a-typography-text type="secondary">
                {{ t("PLAN_SUPPLY_API_DURATION_CURRENT") }}
              </a-typography-text>
            </a-form-item>
            <a-tag v-if="supplyPlan?.supplyApiEnabled" color="green">{{ t("PLAN_SUPPLY_API_ACTIVE") }}</a-tag>
            <a-space wrap>
              <a-button type="primary" :loading="supplyTokenLoading" @click="handleGenerateSupplyToken">
                {{ supplyPlan?.supplyApiEnabled ? t("PLAN_SUPPLY_API_ROTATE") : t("PLAN_SUPPLY_API_GENERATE") }}
              </a-button>
              <a-button
                v-if="supplyPlan?.supplyApiEnabled"
                danger
                :loading="supplyTokenLoading"
                @click="handleDisableSupplyApi"
              >
                {{ t("PLAN_SUPPLY_API_DISABLE") }}
              </a-button>
            </a-space>
            <a-typography-paragraph type="secondary" style="margin-top: 16px">
              {{ supplyToken ? t("PLAN_SUPPLY_API_COPY_TOKEN_NOW") : t("PLAN_SUPPLY_API_TOKEN_STORED_HASH") }}
            </a-typography-paragraph>
          </a-form>
        </a-modal>
      </div>
    </template>
  </CardPanel>
</template>

<style scoped lang="scss">
.plan-manage-embedded {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
}
.plan-manage-card {
  min-width: 0;
  padding: 16px;
  text-align: left;
}

.plan-toolbar {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.plan-row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  /* Two compact controls keep the row single-line; no wrapping, no tall rows. */
  white-space: nowrap;
}

.plan-action-dropdown {
  padding: 4px;
  background: var(--surface-elevated, var(--background-color-white));
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  box-shadow: 0 6px 18px var(--card-shadow-color);
}

.plan-action-dropdown :deep(.ant-btn) {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
}

.supply-token-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}

.supply-api-endpoint {
  display: block;
  overflow-wrap: anywhere;
}

@media (max-width: 575px) {
  .plan-manage-card { padding: 0; }
  .plan-create-button { width: 100%; }
  .plan-row-actions :deep(.ant-btn),
  .plan-action-dropdown :deep(.ant-btn),
  .plan-create-button,
  .supply-token-row :deep(.ant-btn) { min-height: 44px; }
  .supply-token-row { grid-template-columns: minmax(0, 1fr); }
}
</style>
