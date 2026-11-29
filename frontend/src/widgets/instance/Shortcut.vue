<script setup lang="ts">
import CardPanel from "@/components/CardPanel.vue";
import { openInstanceTagsEditor, useDeleteInstanceDialog } from "@/components/fc/index";
import { useAppRouters } from "@/hooks/useAppRouters";
import { useLayoutCardTools } from "@/hooks/useCardTools";
import { requiresMinecraftEula, useInstanceInfo, verifyEULA } from "@/hooks/useInstance";
import { useInstancePermission } from "@/hooks/useInstancePermission";
import { t } from "@/lang/i18n";
import {
  killInstance,
  openInstance,
  restartInstance,
  stopInstance,
  updateInstance
} from "@/services/apis/instance";
import { useLayoutContainerStore } from "@/stores/useLayoutContainerStore";
import { arrayFilter } from "@/tools/array";
import { formatMemoryUsage } from "@/tools/memory";
import { parseTimestamp } from "@/tools/time";
import { reportErrorMsg } from "@/tools/validator";
import type { InstanceDetail, LayoutCard } from "@/types/index";
import {
  CheckCircleOutlined,
  CloseOutlined,
  CloudDownloadOutlined,
  CodeOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  RedoOutlined,
  TagsOutlined,
  UserOutlined
} from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import prettyBytes, { type Options as PrettyOptions } from "pretty-bytes";
import { computed, ref } from "vue";
import isEqual from "lodash/isEqual";

const props = defineProps<{
  card: LayoutCard;
  targetInstanceInfo?: InstanceDetail;
  targetDaemonId?: string;
}>();

const emits = defineEmits(["refreshList"]);

const { containerState } = useLayoutContainerStore();
const { getMetaOrRouteValue } = useLayoutCardTools(props.card);
const { toPage } = useAppRouters();
const instanceId = props.targetInstanceInfo?.instanceUuid || getMetaOrRouteValue("instanceId");
const daemonId = props.targetDaemonId || getMetaOrRouteValue("daemonId");
const permissions = useInstancePermission(daemonId, instanceId);
const canStart = permissions.can("instance.start");
const canStop = permissions.can("instance.stop");
const canRestart = permissions.can("instance.restart");
const canKill = permissions.can("instance.kill");
const canConfig = permissions.can("instance.config");

// 列表页传进来的对象有可能只有 instanceUuid / status，没有 config 与 info。
// 以前只要 targetInstanceInfo 存在就不发请求，于是卡片会一直空着：
// 标题没有实例名，下面也没有任何数字。现在按“有没有 config + info”判断，
// 缺详情就自己补一次 detail 请求。
const passedDetailUsable = !!props.targetInstanceInfo?.config && props.targetInstanceInfo.info != null;

const { statusText, isRunning, isStopped, instanceTypeText, instanceInfo, isStarting } =
  useInstanceInfo({
    instanceId: passedDetailUsable ? undefined : instanceId,
    daemonId: passedDetailUsable ? undefined : daemonId,
    autoRefresh: props.targetInstanceInfo ? false : true,
    instanceInfo: passedDetailUsable ? ref(props.targetInstanceInfo!) : undefined
  });

/** 详情还没到手：卡片先出骨架，不要留一张空白卡 */
const isPending = computed(() => !instanceInfo.value?.config);

const operationConfig = {
  params: {
    uuid: instanceId || "",
    daemonId: daemonId || ""
  }
};

const { isLoading: openLoading, execute: executeOpen } = openInstance();
const { isLoading: stopLoading, execute: executeStop } = stopInstance();
const { isLoading: restartLoading, execute: executeRestart } = restartInstance();
const { isLoading: killLoading, execute: executeKill } = killInstance();
const { isLoading: updateLoading, execute: executeUpdate } = updateInstance();

const prettyBytesConfig: PrettyOptions = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  binary: true
};

const formatStorageUsage = (usage?: number, limit?: number) => {
  const fUsage = prettyBytes(usage ?? 0, prettyBytesConfig);
  const fLimit = prettyBytes(limit ?? 0, prettyBytesConfig);
  return limit ? `${fUsage} / ${fLimit}` : fUsage;
};

const formatNetworkSpeed = (bytes?: number) =>
  prettyBytes(bytes ?? 0, {
    ...prettyBytesConfig,
    binary: false
  }) + "/s";

const formatTrafficUsage = (bytes?: number) =>
  prettyBytes(bytes ?? 0, {
    ...prettyBytesConfig,
    binary: false
  });

const refreshList = () => {
  setTimeout(() => {
    emits("refreshList");
  }, 500);
};

const actions = {
  start: async () => {
    if (requiresMinecraftEula(instanceInfo.value?.config?.type)) {
      const flag = await verifyEULA(instanceId ?? "", daemonId ?? "");
      if (!flag) return;
    }
    await executeOpen(operationConfig);
    message.success(t("TXT_CODE_e13abbb1"));
  },
  stop: async () => {
    await executeStop(operationConfig);
    message.success(t("TXT_CODE_efb6d377"));
  },
  restart: async () => {
    await executeRestart(operationConfig);
    message.success(t("TXT_CODE_efb6d377"));
  },
  kill: async () => {
    await executeKill(operationConfig);
    message.success(t("TXT_CODE_efb6d377"));
  },
  update: async () => {
    await executeUpdate({
      params: {
        uuid: instanceId || "",
        daemonId: daemonId || "",
        task_name: "update"
      },
      data: {
        time: new Date().getTime()
      }
    });
    message.success(t("TXT_CODE_b1600db0"));
  }
};

const execInstanceAction = async (
  event: MouseEvent,
  actName: "start" | "stop" | "restart" | "kill" | "update"
) => {
  const action = actions[actName];
  try {
    if (action) {
      await action();
      refreshList();
    }
  } catch (error) {
    reportErrorMsg(error);
  }
};

const instanceOperations = computed(() =>
  arrayFilter([
    {
      title: t("TXT_CODE_57245e94"),
      icon: PlayCircleOutlined,
      click: async (event: MouseEvent): Promise<void> => {
        event.stopPropagation();
        await execInstanceAction(event, "start");
      },
      loading: openLoading.value,
      disabled: containerState.isDesignMode,
      condition: () => isStopped.value && canStart.value
    },
    {
      title: t("TXT_CODE_b1dedda3"),
      icon: PauseCircleOutlined,
      click: (event: MouseEvent) => {
        event.stopPropagation();
        Modal.confirm({
          title: t("TXT_CODE_893567ac"),
          content: t("TXT_CODE_6da85509"),
          onOk: async () => {
            execInstanceAction(event, "stop");
          }
        });
        return false;
      },
      loading: stopLoading.value,
      disabled: containerState.isDesignMode,
      condition: () => isRunning.value && canStop.value
    },
    {
      title: t("TXT_CODE_47dcfa5"),
      icon: RedoOutlined,
      click: async (event: MouseEvent) => {
        event.stopPropagation();
        Modal.confirm({
          title: t("TXT_CODE_893567ac"),
          content: t("TXT_CODE_f6bd907d"),
          onOk: async () => {
            execInstanceAction(event, "restart");
          }
        });
      },
      loading: restartLoading.value,
      disabled: containerState.isDesignMode,
      condition: () => isRunning.value && canRestart.value
    },
    {
      title: t("TXT_CODE_40ca4f2"),
      icon: CloudDownloadOutlined,
      click: async (event: MouseEvent) => {
        event.stopPropagation();
        execInstanceAction(event, "update");
      },
      loading: updateLoading.value,
      disabled: containerState.isDesignMode,
      condition: () => isStopped.value && canConfig.value
    },
    {
      title: t("TXT_CODE_7b67813a"),
      icon: CloseOutlined,
      click: async (event: MouseEvent) => {
        event.stopPropagation();
        Modal.confirm({
          title: t("TXT_CODE_893567ac"),
          content: t("TXT_CODE_ec08484"),
          onOk: async () => {
            execInstanceAction(event, "kill");
          }
        });
      },
      loading: killLoading.value,
      disabled: containerState.isDesignMode,
      danger: true,
      condition: () => !isStopped.value && canKill.value
    },
    {
      area: true
    },
    {
      title: t("TXT_CODE_78e88c3f"),
      icon: TagsOutlined,
      click: async (event: MouseEvent): Promise<void> => {
        event.stopPropagation();
        if (instanceId && daemonId) {
          const tags = instanceInfo.value?.config.tag || [];
          const newTags = await openInstanceTagsEditor(instanceId, daemonId, tags);
          if (!isEqual(newTags, tags)) refreshList();
        }
      },
      disabled: containerState.isDesignMode,
      condition: () => canConfig.value
    },
    {
      title: t("TXT_CODE_524e3036"),
      icon: CodeOutlined,
      click: (event: MouseEvent) => {
        event.stopPropagation();
        toPage({
          path: "/instances/terminal",
          query: {
            daemonId,
            instanceId
          }
        });
      },
      disabled: containerState.isDesignMode
    },
    {
      title: t("TXT_CODE_a0e19f38"),
      icon: DeleteOutlined,
      click: async (event: MouseEvent) => {
        event.stopPropagation();
        const deleteInstanceResult = await useDeleteInstanceDialog(
          instanceId || "",
          daemonId || ""
        );
        if (!deleteInstanceResult) return;
        message.success(t("TXT_CODE_f486dbb4"));
        refreshList();
      },
      danger: true,
      disabled: containerState.isDesignMode,
      condition: () => !permissions.isShared.value
    }
  ])
);
</script>

<template>
  <CardPanel style="width: 100%; height: 100%; position: relative">
    <template #title>
      <span v-if="instanceInfo?.config?.nickname">{{ instanceInfo.config.nickname }}</span>
      <span v-else class="sk-bar sk-title" />
    </template>
    <template #operator> </template>
    <template #body>
      <div v-if="isPending" class="instance-card-body">
        <div class="sk-bar sk-tag" />
        <div class="sk-bar sk-line" style="width: 82%" />
        <div class="sk-bar sk-line" style="width: 64%" />
        <div class="sk-bar sk-line" style="width: 74%" />
      </div>
      <div v-else class="instance-card-body">
        <a-typography-paragraph>
          <div class="mb-8 flex" style="flex-wrap: wrap; gap: 8px">
            <a-tag
              class="m-0"
              :color="isRunning ? 'green' : isStarting ? 'pink' : ''"
              :style="{
                opacity: isRunning || isStarting ? '1' : '0.5'
              }"
            >
              <span v-if="isRunning">
                <CheckCircleOutlined />
                {{ statusText }}
              </span>
              <span v-else-if="isStopped">
                <ExclamationCircleOutlined />
                {{ statusText }}
              </span>
              <span v-else>
                <ExclamationCircleOutlined />
                {{ statusText }}
              </span>
            </a-tag>

            <div v-if="instanceInfo?.config.tag && instanceInfo?.config.tag.length > 0">|</div>
            <a-tag v-for="item in instanceInfo?.config.tag" :key="item" class="m-0">
              {{ item }}
            </a-tag>
          </div>
          <div class="instance-info-line">
            <span class="title">{{ t("TXT_CODE_2f291d8b") }}:</span>
            <span class="value"> {{ instanceTypeText }}</span>
          </div>
          <div class="instance-info-line">
            <span class="title">{{ t("TXT_CODE_34611898") }}:</span>
            <span class="value"> {{ parseTimestamp(instanceInfo?.config.lastDatetime) }}</span>
          </div>
          <div v-if="instanceInfo?.config.endTime" class="instance-info-line">
            <span class="title">{{ t("TXT_CODE_fa920c0") }}:</span>
            <span> {{ parseTimestamp(instanceInfo?.config.endTime) }}</span>
          </div>
          <div v-if="instanceInfo?.config?.processType !== 'docker'" class="instance-info-line">
            <span class="title">{{ t("TXT_CODE_593ee330") }}:</span>
            <span class="value">
              {{
                instanceInfo?.info?.memoryUsage != null
                  ? formatMemoryUsage(instanceInfo.info.memoryUsage, instanceInfo.info.memoryLimit)
                  : "--"
              }}
            </span>
          </div>
          <template v-if="instanceInfo?.config?.processType === 'docker'">
            <div class="instance-info-line">
              <span class="title">{{ t("TXT_CODE_b862a158") }}:</span>
              <span class="value">
                {{
                  instanceInfo?.info?.cpuUsage != null
                    ? parseInt(String(instanceInfo.info.cpuUsage)) + "%"
                    : "--"
                }}
              </span>
            </div>
            <div class="instance-info-line">
              <span class="title">{{ t("TXT_CODE_593ee330") }}:</span>
              <span class="value">
                {{
                  instanceInfo?.info?.memoryUsage != null
                    ? formatMemoryUsage(instanceInfo.info.memoryUsage, instanceInfo.info.memoryLimit)
                    : "--"
                }}
              </span>
            </div>
            <div class="instance-info-line">
              <span class="title">{{ t("TXT_CODE_DISK_USAGE") }}:</span>
              <span class="value">
                {{
                  instanceInfo?.info?.storageUsage != null
                    ? formatStorageUsage(
                        instanceInfo.info.storageUsage,
                        instanceInfo.info.storageLimit
                      )
                    : "--"
                }}
              </span>
            </div>
            <div
              v-if="instanceInfo?.info.rxRate != null || instanceInfo?.info.txRate != null"
              class="instance-info-line"
            >
              <span class="title"> {{ t("TXT_CODE_network_bandwidth") }}: </span>
              <span class="value">
                ↓{{ formatNetworkSpeed(instanceInfo?.info.rxRate) }} ↑{{
                  formatNetworkSpeed(instanceInfo?.info.txRate)
                }}
              </span>
            </div>
          </template>
          <div v-if="instanceInfo?.info.mcPingOnline" class="instance-info-line">
            <span class="title">{{ t("TXT_CODE_e4dce83f") }}:</span>
            <span class="value" style="vertical-align: middle">
              <UserOutlined />
              {{ instanceInfo?.info.currentPlayers }} / {{ instanceInfo?.info.maxPlayers }}
            </span>
          </div>
        </a-typography-paragraph>

        <a-space wrap :size="6" class="instance-card-actions mb-4">
          <div v-for="item in instanceOperations" :key="item.title">
            <a-divider v-if="item.area" type="vertical" />
            <a-tooltip v-else :title="item.title">
              <a-button
                size="small"
                :aria-label="item.title"
                :loading="item.loading"
                :disabled="item.disabled"
                :danger="item.danger"
                @click="item.click"
              >
                <component :is="item.icon" style="font-size: 13px"></component>
              </a-button>
            </a-tooltip>
          </div>
        </a-space>
      </div>
    </template>
  </CardPanel>
</template>

<style lang="scss" scoped>
.instance-card {
  cursor: pointer;
  min-height: 170px;
  transition: border 0.3s ease;
}
.instance-card:hover {
  border: 1px solid var(--color-gray-8);
  box-shadow: 0 2px 4px 0 rgba(0, 0, 0, 0.16);
}
.instance-tag-container {
  margin-left: -4px;
  margin-right: -4px;
}
.group-name-tag {
  margin: 4px;
}

.instance-card-body {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
  height: 100%;
}

/* 详情未就绪时的骨架，避免出现“空白卡片” */
.sk-bar {
  display: block;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    rgba(120, 140, 155, 0.1),
    rgba(120, 140, 155, 0.24),
    rgba(120, 140, 155, 0.1)
  );
  background-size: 200% 100%;
  animation: sk-shimmer 1.1s ease-in-out infinite;
}

.sk-title {
  width: 108px;
  height: 14px;
}
.sk-tag {
  width: 58px;
  height: 20px;
  margin-bottom: 12px;
}
.sk-line {
  height: 12px;
  margin-bottom: 10px;
}

@keyframes sk-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.instance-info-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 13px;

  .title {
    flex: 0 0 auto;
    margin-right: 10px;
  }

  .value {
    min-width: 0;
    opacity: 0.8;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

:deep(.card-panel-title) {
  min-width: 0;
}

:deep(.card-panel-title > div:first-child) {
  min-width: 0;
  overflow: hidden;
}

:deep(.card-panel-title .ant-typography) {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.ant-typography) {
  margin-bottom: 0;
}

.instance-card-actions {
  width: 100%;
}

.instance-card-actions :deep(.ant-space-item) {
  flex: 0 0 auto;
}

.instance-card-actions :deep(.ant-btn) {
  width: 28px;
  min-width: 28px;
  height: 28px;
  padding: 0;
}

@media (max-width: 420px) {
  .instance-info-line {
    font-size: 12px;
  }
}

/*
 * 手机端操作区重排。
 * 原来是 28x28 的小图标按钮靠 a-space 自动换行：一屏六七个目标又小又参差不齐，
 * 手指很容易点错（这也是"挤"的主因之一）。
 * 现在窄屏改成等宽网格，每个按钮撑满一格并保证 40px 触控高度；
 * 分隔符在网格里没有意义，直接隐藏。
 */
@media (max-width: 640px) {
  .instance-card-actions {
    display: grid !important;
    grid-template-columns: repeat(auto-fit, minmax(40px, 1fr));
    gap: 6px;
    width: 100%;
  }

  .instance-card-actions :deep(.ant-space-item) {
    width: 100%;
    min-width: 0;
  }

  .instance-card-actions :deep(.ant-divider) {
    display: none;
  }

  .instance-card-actions :deep(.ant-btn) {
    width: 100%;
    min-width: 40px;
    height: 40px;
  }
}
</style>
