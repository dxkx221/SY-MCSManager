<script setup lang="ts">
import type { LayoutCard } from "@/types";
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
import { useDockerNetworkModes } from "@/hooks/useDockerNetworkModes";
import { t } from "@/lang/i18n";

defineProps<{ card: LayoutCard; embedded?: boolean }>();

// ─── 套餐列表 ───
const plans = ref<RedeemPlanItem[]>([]);
const planNodes = ref<any[]>([]);
const plansLoading = ref(false);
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
const editingPlan = ref<RedeemPlanItem | null>(null);
const showSupplySettings = ref(false);
const supplyPlan = ref<RedeemPlanItem | null>(null);
const supplyToken = ref("");
const supplyTokenLoading = ref(false);
const supplyApiEndpoint = computed(() => supplyPlan.value
  ? window.location.origin + "/api/redeem/supply/" + encodeURIComponent(supplyPlan.value.id)
  : "");
const { networkModes, networkModesLoading, loadNetworkModes } = useDockerNetworkModes();

const defaultPlanForm = () => ({
  name: "", durationUnit: "hour", durationValue: 24,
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

const durationUnits = [
  { label: "小时", value: "hour" },
  { label: "天", value: "day" },
  { label: "月 (30天)", value: "month" },
  { label: "年 (365天)", value: "year" },
  { label: "永久", value: "permanent" }
];

const suffixTypes = [
  { label: "用户哈希 (6位)", value: "userhash" },
  { label: "用户名", value: "username" },
  { label: "数字递增", value: "increment" },
  { label: "自定义文本", value: "custom" },
  { label: "随机小写字母 (6位)", value: "random" }
];

const planColumns = [
  { title: "名称", key: "name", dataIndex: "name" },
  { title: "镜像", key: "image", dataIndex: "image" },
  { title: "时长", key: "duration" },
  { title: "操作", key: "actions" }
];

const formatDuration = (p: RedeemPlanItem) => {
  if (p.durationUnit === "permanent") return "永久";
  const map: Record<string, string> = { hour: "小时", day: "天", month: "月", year: "年" };
  return `${p.durationValue || 0} ${map[p.durationUnit] || "小时"}`;
};

const loadData = async () => {
  plansLoading.value = true;
  try {
    const planRes = await listRedeemPlans().execute();
    plans.value = planRes.value ?? [];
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
  editingPlan.value = null;
  planForm.value = { ...defaultPlanForm() };
  void loadNetworkModes("", planForm.value.networkMode);
  showPlanForm.value = true;
};

const openEditPlan = async (plan: RedeemPlanItem) => {
  editingPlan.value = plan;
  planForm.value = {
    name: plan.name || "",
    durationUnit: plan.durationUnit || "hour",
    durationValue: plan.durationValue || 24,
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
  await loadNetworkModes(planForm.value.daemonId, planForm.value.networkMode);
};

const handleDaemonChange = async (value: unknown): Promise<void> => {
  const daemonId = typeof value === "string" ? value : "";
  planForm.value.networkMode = "bridge";
  await loadNetworkModes(daemonId, planForm.value.networkMode);
};

const parseExtraVolumes = (raw: string): string[] | null => {
  const entries = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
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
  if (!planForm.value.name.trim()) {
    planForm.value.name = planForm.value.image.trim() || "Docker 套餐";
  }
  if (!planForm.value.image.trim()) {
    message.warning("请填写 Docker 镜像");
    return;
  }
  if (!planForm.value.daemonId.trim()) {
    message.warning("请选择部署节点");
    return;
  }
  if (!planForm.value.networkMode.trim()) {
    message.warning(t("PLAN_NETWORK_MODE_REQUIRED"));
    return;
  }
  planForm.value.productId = planForm.value.productId || 1;
  const extraVolumes = parseExtraVolumes(planForm.value.extraVolumes);
  if (extraVolumes === null) return;
  const planData = { ...planForm.value, extraVolumes };
  try {
    if (editingPlan.value) {
      await updateRedeemPlan().execute({ data: { id: editingPlan.value.id, ...planData } });
      message.success("套餐已更新");
    } else {
      await createRedeemPlan().execute({ data: planData });
      message.success("套餐已创建");
    }
    showPlanForm.value = false;
    await loadData();
  } catch (err: any) { reportErrorMsg(err); }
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
        await deleteRedeemPlans().execute({ data: [id] });
        message.success("已删除");
        await loadData();
      } catch (err: any) { reportErrorMsg(err); }
    }
  });
};

onMounted(() => { loadData(); });
</script>

<template>
  <CardPanel :class="{ 'plan-manage-embedded': embedded }" :padding="!embedded" :full-height="!embedded">
    <template v-if="!embedded" #title>{{ card.title || "套餐管理" }}</template>
    <template #body>
      <div class="plan-manage-card">
        <div class="plan-toolbar">
          <a-button type="primary" class="plan-create-button" @click="openNewPlan">新建套餐</a-button>
        </div>

        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="planColumns"
          :data-source="plans"
          :loading="plansLoading"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'duration'">
              {{ formatDuration(record as RedeemPlanItem) }}
            </template>
            <template v-else-if="column.key === 'actions'">
              <div class="plan-row-actions">
                <a-button type="link" @click="openEditPlan(record as RedeemPlanItem)">
                  <template #icon><EditOutlined /></template>
                  {{ t("TXT_CODE_EDIT") }}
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

        <!-- 套餐表单弹窗 -->
        <a-modal
          v-model:visible="showPlanForm"
          :title="editingPlan ? '编辑套餐' : '新建套餐'"
          @ok="handleSavePlan"
          width="720px"
        >
          <a-form :model="planForm" layout="vertical">
            <!-- 基本信息 -->
            <a-row :gutter="16">
              <a-col :xs="24" :sm="8">
                <a-form-item label="套餐名称">
                  <a-input v-model:value="planForm.name" placeholder="可选，留空用镜像名" />
                </a-form-item>
              </a-col>
              <a-col :xs="24" :sm="8">
                <a-form-item label="时长单位">
                  <a-select v-model:value="planForm.durationUnit" :options="durationUnits" />
                </a-form-item>
              </a-col>
              <a-col :xs="24" :sm="8" v-if="planForm.durationUnit !== 'permanent'">
                <a-form-item label="时长数值">
                  <a-input-number v-model:value="planForm.durationValue" :min="1" :max="9999" style="width: 100%" />
                </a-form-item>
              </a-col>
            </a-row>

            <!-- 资源 -->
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

            <!-- Docker 镜像 + 节点 -->
            <a-row :gutter="16">
              <a-col :xs="24" :sm="12">
                <a-form-item label="Docker 镜像" required>
                  <a-input v-model:value="planForm.image" placeholder="例如：itzg/minecraft-server" />
                </a-form-item>
              </a-col>
              <a-col :xs="24" :sm="12">
                <a-form-item label="部署节点" required>
                  <a-select
                    v-model:value="planForm.daemonId"
                    placeholder="请选择节点"
                    style="width: 100%"
                    @change="handleDaemonChange"
                  >
                    <a-select-option v-for="n in planNodes" :key="n.uuid" :value="n.uuid">
                      {{ n.remarks || n.ip || n.uuid }}
                    </a-select-option>
                  </a-select>
                </a-form-item>
              </a-col>
            </a-row>

            <a-form-item :label="t('PLAN_NETWORK_MODE')" required>
              <a-select
                v-model:value="planForm.networkMode"
                :disabled="!planForm.daemonId"
                :loading="networkModesLoading"
                :placeholder="t('PLAN_NETWORK_MODE_PLACEHOLDER')"
                style="width: 100%"
                @focus="loadNetworkModes(planForm.daemonId, planForm.networkMode)"
              >
                <a-select-option v-for="mode in networkModes" :key="mode" :value="mode">
                  {{ mode }}
                </a-select-option>
              </a-select>
              <a-typography-text type="secondary">
                {{ t("PLAN_NETWORK_MODE_HINT") }}
              </a-typography-text>
            </a-form-item>

            <!-- 端口映射（开关 + 内容） -->
            <a-form-item>
              <template #label>
                <a-space>
                  端口映射
                  <a-switch v-model:checked="planForm.portsEnabled" size="small" />
                </a-space>
              </template>
              <a-textarea
                v-if="planForm.portsEnabled"
                v-model:value="planForm.ports"
                placeholder="25565:25565/tcp"
                :rows="2"
              />
            </a-form-item>

            <!-- 环境变量（开关 + 内容） -->
            <a-form-item>
              <template #label>
                <a-space>
                  环境变量
                  <a-switch v-model:checked="planForm.envEnabled" size="small" />
                </a-space>
              </template>
              <a-textarea
                v-if="planForm.envEnabled"
                v-model:value="planForm.env"
                placeholder="EULA=TRUE&#10;VERSION=1.21"
                :rows="3"
              />
            </a-form-item>

            <a-form-item label="额外挂载目录（每行一条）">
              <a-textarea
                v-model:value="planForm.extraVolumes"
                placeholder="/srv/shared|/data/shared&#10;/srv/config|/config"
                :rows="3"
              />
              <a-typography-text type="secondary">
                主机路径|容器路径。主机路径位于所选部署节点；留空则不添加额外挂载。
              </a-typography-text>
            </a-form-item>

            <!-- 启动/停止/工作目录 -->
            <a-form-item label="自定义启动命令">
              <a-input v-model:value="planForm.startupCmd" placeholder="留空使用镜像默认命令" />
            </a-form-item>
            <a-form-item label="停止命令">
              <a-input v-model:value="planForm.stopCmd" placeholder="留空使用镜像默认" />
            </a-form-item>
            <a-form-item label="工作目录">
              <a-input v-model:value="planForm.cwd" placeholder="容器内工作目录" />
            </a-form-item>

            <!-- 实例命名 -->
            <a-divider>实例命名规则</a-divider>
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

            <!-- 备注 -->
            <a-form-item label="管理员备注">
              <a-input v-model:value="planForm.note" placeholder="管理员备注" />
            </a-form-item>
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
              <a-typography-text code class="supply-api-endpoint">{{ supplyApiEndpoint }}?count=100</a-typography-text>
              <a-typography-text type="secondary">{{ t("PLAN_SUPPLY_API_COUNT_HINT") }}</a-typography-text>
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
  margin-bottom: 16px;
}

.plan-row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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
