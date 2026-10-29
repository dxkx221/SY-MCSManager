<script setup lang="ts">
import CardPanel from "@/components/CardPanel.vue";
import { openMarketDialog, openRenewalDialog } from "@/components/fc";
import IconBtn from "@/components/IconBtn.vue";
import TerminalNoticeBar from "@/components/TerminalNoticeBar.vue";
import TerminalCore from "@/components/TerminalCore.vue";
import TerminalTopTags from "@/components/TerminalTopTags.vue";
import { useLayoutCardTools } from "@/hooks/useCardTools";
import { INSTANCE_TYPE_TRANSLATION, requiresMinecraftEula, verifyEULA } from "@/hooks/useInstance";
import { useScreen } from "@/hooks/useScreen";
import { t } from "@/lang/i18n";
import {
  killInstance,
  openInstance,
  renameInstance,
  restartInstance,
  stopInstance,
  updateInstance
} from "@/services/apis/instance";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { terminalMarqueeInfo } from "@/services/apis";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types";
import { INSTANCE_CRASH_TIMEOUT, INSTANCE_STATUS } from "@/types/const";
import {
  CheckCircleOutlined,
  CloseOutlined,
  CloudDownloadOutlined,
  CloudServerOutlined,
  DownOutlined,
  EditOutlined,
  InfoCircleOutlined,
  InteractionOutlined,
  LaptopOutlined,
  LoadingOutlined,
  MoneyCollectOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  RedoOutlined
} from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import { computed, h, onMounted, onUnmounted, ref } from "vue";
import { GLOBAL_INSTANCE_NAME } from "../../config/const";
import { useTerminal, type UseTerminalHook } from "../../hooks/useTerminal";
import { arrayFilter } from "../../tools/array";

const props = defineProps<{
  card: LayoutCard;
}>();

const { isPhone } = useScreen();
const { state, isAdmin } = useAppStateStore();
const { getMetaOrRouteValue } = useLayoutCardTools(props.card);

// The `useTerminal` is shared by this component and `TerminalCore`.
// Please do not initialize `useTerminal` in this component; all initialization logic should be placed in its child component `TerminalCore.vue`.
// The state of the shared terminal is used here.
const terminalHook: UseTerminalHook = useTerminal();
const {
  state: instanceInfo,
  isStopped,
  isRunning,
  isBuys,
  isGlobalTerminal,
  isDockerMode,
  clearTerminal
} = terminalHook;

const instanceId = getMetaOrRouteValue("instanceId");
const daemonId = getMetaOrRouteValue("daemonId");
const viewType = getMetaOrRouteValue("viewType", false);
const innerTerminalType = computed(() => props.card.width === 12 && viewType === "inner");
const instanceTypeText = computed(
  () => INSTANCE_TYPE_TRANSLATION[instanceInfo.value?.config.type ?? -1]
);
const terminalMarqueeText = ref("");
const renameDialogOpen = ref(false);
const nicknameDraft = ref("");
const { execute: rename, isLoading: isRenaming } = renameInstance();

const openRenameDialog = () => {
  nicknameDraft.value = instanceInfo.value?.config.nickname || "";
  renameDialogOpen.value = true;
};

const submitRename = async () => {
  const nickname = nicknameDraft.value.trim();
  if (!nickname) return message.warning("实例名不能为空");
  if (nickname.length > 64) return message.warning("实例名不能超过 64 个字符");
  try {
    await rename({
      params: { uuid: instanceId || "", daemonId: daemonId || "" },
      data: { nickname }
    });
    if (instanceInfo.value) instanceInfo.value.config.nickname = nickname;
    renameDialogOpen.value = false;
    message.success("实例名已更新");
  } catch (error: any) {
    reportErrorMsg(error);
  }
};

const loadTerminalMarquee = async () => {
  try {
    const res = await terminalMarqueeInfo().execute({ forceRequest: true });
    terminalMarqueeText.value = String(res.value?.terminalMarqueeText || "").trim();
  } catch {
    terminalMarqueeText.value = "";
  }
};

const { execute: requestOpenInstance, isLoading: isOpenInstanceLoading } = openInstance();

let checkRunningTimer: NodeJS.Timeout;
const toOpenInstance = async () => {
  if (checkRunningTimer) clearTimeout(checkRunningTimer);
  try {
    if (requiresMinecraftEula(instanceInfo.value?.config?.type)) {
      const flag = await verifyEULA(instanceId ?? "", daemonId ?? "");
      if (!flag) return;
    }

    clearTerminal();
    await requestOpenInstance({
      params: {
        uuid: instanceId ?? "",
        daemonId: daemonId ?? ""
      }
    });

    checkRunningTimer = setTimeout(() => {
      if (terminalHook.isStopped.value) {
        Modal.error({
          title: t("TXT_CODE_ac405b50"),
          content: h("div", [
            h("p", t("TXT_CODE_3409258a")),
            h("p", `${t("TXT_CODE_973414e1")}：${instanceInfo.value?.config.startCommand || ""}`),
            isDockerMode.value &&
              h("p", `${t("TXT_CODE_44b585c7")}：${instanceInfo.value?.config.docker.image || ""}`)
          ])
        });
      }
    }, INSTANCE_CRASH_TIMEOUT);
  } catch (error: any) {
    reportErrorMsg(error);
  }
};

const updateCmd = computed(() => (instanceInfo.value?.config.updateCommand ? true : false));
const instanceStatusText = computed(() => INSTANCE_STATUS[instanceInfo.value?.status ?? -1]);
const quickOperations = computed(() =>
  arrayFilter([
    {
      title: t("TXT_CODE_57245e94"),
      icon: PlayCircleOutlined,
      noConfirm: false,
      type: "default",
      class: "button-color-success",
      click: toOpenInstance,
      props: {},
      condition: () => isStopped.value
    },
    {
      title: t("TXT_CODE_b1dedda3"),
      icon: PauseCircleOutlined,
      type: "default",
      click: async () => {
        try {
          await stopInstance().execute({
            params: {
              uuid: instanceId || "",
              daemonId: daemonId || ""
            }
          });
        } catch (error: any) {
          reportErrorMsg(error);
        }
      },
      props: {
        danger: true
      },
      condition: () => isRunning.value
    }
  ])
);
const instanceOperations = computed(() =>
  arrayFilter([
    {
      title: t("TXT_CODE_47dcfa5"),
      icon: RedoOutlined,
      type: "default",
      noConfirm: false,
      click: async () => {
        try {
          await restartInstance().execute({
            params: {
              uuid: instanceId || "",
              daemonId: daemonId || ""
            }
          });
        } catch (error: any) {
          reportErrorMsg(error);
        }
      },
      condition: () => isRunning.value
    },
    {
      title: t("TXT_CODE_7b67813a"),
      icon: CloseOutlined,
      type: "danger",
      class: "color-warning",
      click: async () => {
        try {
          await killInstance().execute({
            params: {
              uuid: instanceId || "",
              daemonId: daemonId || ""
            }
          });
        } catch (error: any) {
          reportErrorMsg(error);
        }
      },
      condition: () => !isStopped.value
    },
    {
      title: t("TXT_CODE_40ca4f2"),
      type: "default",
      icon: CloudDownloadOutlined,
      click: async () => {
        try {
          clearTerminal();
          await updateInstance().execute({
            params: {
              uuid: instanceId || "",
              daemonId: daemonId || "",
              task_name: "update"
            },
            data: {
              time: new Date().getTime()
            }
          });
        } catch (error: any) {
          reportErrorMsg(error);
        }
      },
      condition: () => isStopped.value && updateCmd.value
    },
    {
      title: t("TXT_CODE_b19ed1dd"),
      icon: InteractionOutlined,
      noConfirm: true,
      click: async () => {
        try {
          clearTerminal();
          await openMarketDialog(daemonId ?? "", instanceId ?? "", {
            autoInstall: true,
            onlyDockerTemplate: isDockerMode.value
          });
        } catch (error: any) {
          // ignore
        }
      },
      props: {},
      condition: () =>
        isStopped.value &&
        (state.settings.allowUsePreset || isAdmin.value) &&
        !isGlobalTerminal.value
    },
    {
      title: t("TXT_CODE_f77093c8"),
      icon: MoneyCollectOutlined,
      noConfirm: true,
      click: async () => {
        await openRenewalDialog(
          instanceInfo.value?.instanceUuid ?? "",
          daemonId ?? "",
          instanceInfo.value?.config.category ?? 0
        );
      },
      props: {},
      condition: () => !!instanceInfo.value?.config?.category
    }
  ])
);

const getInstanceName = computed(() => {
  if (instanceInfo.value?.config.nickname === GLOBAL_INSTANCE_NAME) {
    return t("TXT_CODE_5bdaf23d");
  } else {
    return instanceInfo.value?.config.nickname;
  }
});

onUnmounted(() => {
  if (checkRunningTimer) clearTimeout(checkRunningTimer);
});

onMounted(() => {
  void loadTerminalMarquee();
});
</script>

<template>
  <!-- Terminal Page View -->
  <div v-if="innerTerminalType" class="terminal-page-shell">
    <div class="terminal-page-header">
      <div class="terminal-page-header__left">
        <a-typography-title class="terminal-page-title mb-0" :level="4">
          <CloudServerOutlined />
          <span class="ml-6"> {{ getInstanceName }} </span>
          <a-button size="small" type="text" title="修改实例名" @click="openRenameDialog">
            <EditOutlined />
          </a-button>
        </a-typography-title>
        <div class="terminal-page-badges">
          <a-tag v-if="isRunning" color="green">
            <CheckCircleOutlined />
            {{ instanceStatusText }}
          </a-tag>
          <a-tag v-else-if="isBuys" color="red">
            <LoadingOutlined />
            {{ instanceStatusText }}
          </a-tag>
          <a-tag v-else-if="instanceStatusText">
            <InfoCircleOutlined />
            {{ instanceStatusText }}
          </a-tag>
          <a-tag v-if="instanceTypeText" color="purple"> {{ instanceTypeText }} </a-tag>
          <span v-if="instanceInfo?.watcher && instanceInfo?.watcher > 1 && !isPhone">
            <a-tooltip>
              <template #title>
                {{ t("TXT_CODE_4a37ec9c") }}
              </template>
              <LaptopOutlined />
            </a-tooltip>
            <span class="ml-6 terminal-page-watcher">{{ instanceInfo?.watcher }}</span>
          </span>
        </div>
      </div>
      <div class="terminal-page-header__right">
        <template v-if="!isPhone">
          <template v-for="item in [...quickOperations, ...instanceOperations]" :key="item.title">
            <a-button
              v-if="item.noConfirm"
              class="terminal-page-action"
              :class="item.class ? item.class : ''"
              :danger="item.type === 'danger'"
              :disabled="isOpenInstanceLoading"
              @click="item.click"
            >
              <component :is="item.icon" />
              {{ item.title }}
            </a-button>
            <a-popconfirm
              v-else
              :key="item.title"
              :title="t('TXT_CODE_276756b2')"
              @confirm="item.click"
            >
              <a-button
                class="terminal-page-action"
                :danger="item.type === 'danger'"
                :class="item.class ? item.class : ''"
              >
                <component :is="item.icon" />
                {{ item.title }}
              </a-button>
            </a-popconfirm>
          </template>
        </template>

        <a-dropdown v-else>
          <template #overlay>
            <a-menu>
              <a-menu-item
                v-for="item in [...quickOperations, ...instanceOperations]"
                :key="item.title"
                @click="item.click"
              >
                <component :is="item.icon" />
                {{ item.title }}
              </a-menu-item>
            </a-menu>
          </template>
          <a-button type="primary">
            {{ t("TXT_CODE_fe731dfc") }}
            <DownOutlined />
          </a-button>
        </a-dropdown>
      </div>
    </div>
    <div class="terminal-page-meta">
      <TerminalNoticeBar :text="terminalMarqueeText" />
      <TerminalTopTags :info="instanceInfo?.info" :is-stopped="isStopped" />
    </div>
    <div class="terminal-page-console">
      <TerminalCore
        v-if="instanceId && daemonId"
        :use-terminal-hook="terminalHook"
        :instance-id="instanceId"
        :daemon-id="daemonId"
        :height="card.height"
      />
    </div>
  </div>

  <!-- Other Page View -->
  <CardPanel v-else class="containerWrapper" style="height: 100%">
    <template #title>
      <CloudServerOutlined />
      <span class="ml-8"> {{ getInstanceName }} </span>
      <a-button size="small" type="text" title="修改实例名" @click="openRenameDialog">
        <EditOutlined />
      </a-button>
      <span class="ml-8">
        <a-tag v-if="isRunning" color="green">
          <CheckCircleOutlined />
          {{ instanceStatusText }}
        </a-tag>
        <a-tag v-else-if="isBuys" color="red">
          <LoadingOutlined />
          {{ instanceStatusText }}
        </a-tag>
        <a-tag v-else>
          <InfoCircleOutlined />
          {{ instanceStatusText }}
        </a-tag>
        <a-tag color="purple"> {{ instanceTypeText }} </a-tag>
      </span>
    </template>
    <template #operator>
      <div class="terminal-card-operator">
        <span
          v-for="item in quickOperations"
          :key="item.title"
          size="default"
          class="mr-2"
          v-bind="item.props"
        >
          <IconBtn :icon="item.icon" :title="item.title" @click="item.click"></IconBtn>
        </span>
        <a-dropdown>
          <template #overlay>
            <a-menu>
              <a-menu-item v-for="item in instanceOperations" :key="item.title" @click="item.click">
                <component :is="item.icon"></component>
                <span>&nbsp;{{ item.title }}</span>
              </a-menu-item>
            </a-menu>
          </template>
          <span size="default" type="primary">
            <IconBtn :icon="DownOutlined" :title="t('TXT_CODE_fe731dfc')"></IconBtn>
          </span>
        </a-dropdown>
      </div>
    </template>
    <template #body>
      <div class="terminal-page-shell terminal-page-shell--embedded">
        <div class="terminal-page-meta">
          <TerminalNoticeBar :text="terminalMarqueeText" />
          <TerminalTopTags :info="instanceInfo?.info" :is-stopped="isStopped" />
        </div>
        <div class="terminal-page-console">
          <TerminalCore
            v-if="instanceId && daemonId"
            :use-terminal-hook="terminalHook"
            :instance-id="instanceId"
            :daemon-id="daemonId"
            :height="card.height"
          />
        </div>
      </div>
    </template>
  </CardPanel>

  <a-modal v-model:open="renameDialogOpen" title="修改实例名" :confirm-loading="isRenaming" @ok="submitRename">
    <a-form layout="vertical">
      <a-form-item label="实例名">
        <a-input v-model:value="nicknameDraft" :maxlength="64" show-count placeholder="请输入实例名" @press-enter="submitRename" />
      </a-form-item>
      <a-form-item label="用户名">
        <a-input :value="state.userInfo?.userName || ''" disabled />
      </a-form-item>
    </a-form>
  </a-modal>
</template>

<style lang="scss" scoped>
.terminal-page-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.terminal-page-shell--embedded {
  height: auto;
}

.terminal-page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: nowrap;
  min-width: 0;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.terminal-page-meta {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  background: var(--surface-card, var(--background-color-white));
  backdrop-filter: saturate(145%) blur(16px);
  -webkit-backdrop-filter: saturate(145%) blur(16px);
  box-shadow: 0 10px 30px var(--card-shadow-color);
}

.terminal-page-console {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  min-width: 0;

  > * {
    flex: 1 1 auto;
    min-width: 0;
    width: 100%;
  }
}

.terminal-page-header__left {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.terminal-page-title {
  display: flex;
  align-items: center;
  min-width: 0;
}

.terminal-page-badges {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.terminal-page-watcher {
  opacity: 0.72;
  font-variant-numeric: tabular-nums;
}

.terminal-page-header__right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: nowrap;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  max-width: 100%;
}

.terminal-page-header__right::-webkit-scrollbar {
  display: none;
}

.terminal-page-action {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 6px;
  white-space: nowrap;
}

.terminal-page-tags {
  margin-top: -2px;
  min-width: 0;
  overflow: hidden;
}

.terminal-card-operator {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: nowrap;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.terminal-card-operator::-webkit-scrollbar {
  display: none;
}

@media (max-width: 640px) {
  .terminal-page-header {
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 12px;
  }

  .terminal-page-header__left,
  .terminal-page-header__right {
    flex-basis: 100%;
  }

  .terminal-page-header__right {
    justify-content: flex-start;
    max-width: 100%;
  }
}

// Mobile: the console used to be clamped to the desktop 600px card height, so on
// a phone it collapsed into a thin strip while the header, the notice bar and the
// two cards below it kept their full size. Size the shell against the dynamic
// viewport instead and let the console absorb everything that is left, so the
// terminal always dominates the screen no matter how short the phone is.
@media (max-width: 992px) {
  .terminal-page-shell {
    gap: 8px;
    // The header/nav chrome is ~104px on a phone; everything above that is
    // terminal. min-height 0 keeps flex from collapsing the console.
    height: calc(100vh - 104px);
    height: calc(100dvh - 104px);
    min-height: 380px;
  }

  // The embedded (card) variant is used inside other pages where the viewport is
  // already shared, so give it a fixed, generous share instead.
  .terminal-page-shell--embedded {
    height: 78vh;
    height: 78dvh;
    min-height: 440px;
  }

  .terminal-page-header {
    padding-bottom: 6px;
    gap: 8px;
  }

  .terminal-page-title {
    font-size: 16px;
  }

  .terminal-page-meta {
    padding: 6px 8px;
    gap: 6px;
    // The notice/tag block must never squeeze the console.
    flex: 0 0 auto;
  }

  .terminal-page-console {
    flex: 1 1 auto;
    min-height: 0;
    height: auto;

    > * {
      height: 100%;
      min-height: 0;
    }
  }
}
</style>

<style lang="scss" scoped>
.error-card {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  top: 0;
  z-index: 10;
  border-radius: 20px;

  display: flex;
  align-items: center;
  justify-content: center;

  .error-card-container {
    overflow: hidden;
    max-width: 440px;
    border: 1px solid var(--color-gray-6) !important;
    background-color: var(--color-gray-1);
    border-radius: 4px;
    padding: 12px;
    box-shadow: 0px 0px 2px var(--color-gray-7);
  }

  @media (max-width: 992px) {
    .error-card-container {
      max-width: 90vw !important;
    }
  }
}
.console-wrapper {
  position: relative;

  .terminal-loading {
    z-index: 12;
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
  }

  .terminal-wrapper {
    border: 1px solid var(--card-border-color);
    position: relative;
    overflow: hidden;
    height: 100%;
    background-color: #1e1e1e;
    padding: 8px;
    border-radius: 6px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    .terminal-container {
      // min-width: 1200px;
      height: 100%;
    }

    margin-bottom: 12px;
  }

  .command-input {
    position: relative;

    .history {
      display: flex;
      max-width: 100%;
      overflow: scroll;
      z-index: 10;
      position: absolute;
      top: -35px;
      left: 0;

      li {
        list-style: none;
        span {
          padding: 3px 20px;
          max-width: 300px;
          overflow: hidden;
          text-overflow: ellipsis;
          cursor: pointer;
        }
      }

      &::-webkit-scrollbar {
        width: 0 !important;
        height: 0 !important;
      }
    }
  }
}
</style>
