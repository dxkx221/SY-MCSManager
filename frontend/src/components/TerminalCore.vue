<script setup lang="ts">
import connectErrorImage from "@/assets/daemon_connection_error.png";
import { useCommandHistory } from "@/hooks/useCommandHistory";
import { useInstancePermission } from "@/hooks/useInstancePermission";
import { useXhrPollError } from "@/hooks/useXhrPollError";
import { t } from "@/lang/i18n";
import { getInstanceOutputLog } from "@/services/apis/instance";
import { useLayoutContainerStore } from "@/stores/useLayoutContainerStore";
import { scrubBackendAddress } from "@/tools/validator";
import { CodeOutlined, DeleteOutlined, LoadingOutlined } from "@ant-design/icons-vue";
import { useResizeObserver } from "@vueuse/core";
import { Terminal } from "@xterm/xterm";
import { message } from "ant-design-vue";
import { computed, nextTick, onMounted, ref } from "vue";
import { encodeConsoleColor, type UseTerminalHook } from "../hooks/useTerminal";
import { getRandomId } from "../tools/randId";

const props = defineProps<{
  instanceId: string;
  daemonId: string;
  height: string;
  useTerminalHook: UseTerminalHook;
}>();

const { containerState } = useLayoutContainerStore();

const {
  focusHistoryList,
  selectLocation,
  history,
  commandInputValue,
  handleHistorySelect,
  clickHistoryItem
} = useCommandHistory();

const {
  state,
  events,
  isConnect,
  socketAddress,
  execute: setUpTerminal,
  initTerminalWindow,
  fitTerminal,
  sendCommand,
  clearTerminal,
  writeHistoryLog
} = props.useTerminalHook;

const instanceId = props.instanceId;
const daemonId = props.daemonId;
const canCommand = useInstancePermission(() => props.daemonId, () => props.instanceId).can(
  "instance.command"
);

const terminalDomId = `terminal-window-${getRandomId()}`;
const terminalStageRef = ref<HTMLElement | null>(null);

const socketError = ref<Error>();
const { isXhrPollError, xhrPollErrorReason } = useXhrPollError(socketError);

// 连接失败弹窗里原本直接打印节点地址和原始错误文本，等于把后端定址
// 暴露给任何普通用户（拿到地址即可绕过前置代理直连节点）。展示层统一打码，
// 真实地址仍保留在 console 里供排查。
const displaySocketAddress = computed(() => scrubBackendAddress(socketAddress.value));
const displaySocketError = computed(() => scrubBackendAddress(socketError.value?.message || ""));

let term: Terminal | undefined;

let inputRef = ref<HTMLElement | null>(null);

const handleSendCommand = () => {
  if (focusHistoryList.value) return;
  sendCommand(commandInputValue.value || "");
  commandInputValue.value = "";
};

const handleClickHistoryItem = (item: string) => {
  clickHistoryItem(item);
  inputRef.value?.focus();
};

const initTerminal = async () => {
  if (containerState.isDesignMode) return;
  const dom = terminalStageRef.value || document.getElementById(terminalDomId);
  if (dom) {
    const term = initTerminalWindow(dom);
    return term;
  }
  throw new Error(t("TXT_CODE_42bcfe0c"));
};

useResizeObserver(terminalStageRef, () => {
  fitTerminal();
});

events.on("opened", () => {
  message.success(t("TXT_CODE_e13abbb1"));
});

events.on("stopped", () => {
  message.success(t("TXT_CODE_efb6d377"));
});

events.on("error", (error: Error) => {
  socketError.value = error;
});

events.once("detail", async () => {
  try {
    const { value } = await getInstanceOutputLog().execute({
      params: { uuid: instanceId || "", daemonId: daemonId || "" }
    });

    if (value) {
      if (state.value?.config?.terminalOption?.haveColor) {
        await writeHistoryLog(encodeConsoleColor(value));
      } else {
        await writeHistoryLog(value);
      }
    }
  } catch (error: any) {}
});

const refreshPage = () => {
  window.location.reload();
};

// Initialize the terminal when the component is mounted.
// Do not reinitialize it in the parent component.
onMounted(async () => {
  try {
    if (instanceId && daemonId) {
      await setUpTerminal({
        instanceId,
        daemonId
      });
    }
    term = await initTerminal();
    await nextTick();
    fitTerminal();
  } catch (error: any) {
    console.error(error);
    throw error;
  }
});
</script>

<template>
  <!-- Terminal Page View -->
  <div class="console-wrapper">
    <div v-if="!isConnect" class="terminal-loading">
      <LoadingOutlined style="font-size: 72px; color: white" />
    </div>
    <div class="terminal-button-group position-absolute-right position-absolute-top">
      <ul>
        <li @click="clearTerminal()">
          <a-tooltip placement="top">
            <template #title>
              <span>{{ t("TXT_CODE_b1e2e1b4") }}</span>
            </template>
            <delete-outlined />
          </a-tooltip>
        </li>
      </ul>
    </div>
    <div class="terminal-wrapper position-relative">
      <div class="terminal-container">
        <div
          v-if="!containerState.isDesignMode"
          :id="terminalDomId"
          ref="terminalStageRef"
          class="terminal-stage"
        ></div>
        <div v-else ref="terminalStageRef" class="terminal-stage">
          <p class="terminal-design-tip">{{ $t("TXT_CODE_7ac6f85c") }}</p>
        </div>
      </div>
    </div>
    <div class="command-input">
      <div v-show="focusHistoryList" class="history">
        <li v-for="(item, key) in history" :key="item">
          <a-tag
            :color="key !== selectLocation ? 'blue' : '#108ee9'"
            @click="handleClickHistoryItem(item)"
          >
            {{ item.length > 14 ? item.slice(0, 14) + "..." : item }}
          </a-tag>
        </li>
      </div>
      <a-input
        ref="inputRef"
        v-model:value="commandInputValue"
        :placeholder="t('TXT_CODE_555e2c1b')"
        autofocus
        :disabled="containerState.isDesignMode || !isConnect || !canCommand"
        @press-enter="handleSendCommand"
        @keydown="handleHistorySelect"
      >
        <template #prefix>
          <CodeOutlined style="font-size: 18px" />
        </template>
      </a-input>
    </div>

    <!-- Error Dialog -->
    <div v-if="socketError" class="error-card">
      <div class="error-card-container">
        <a-typography-title :level="5">{{ $t("TXT_CODE_6929b0b2") }}</a-typography-title>
        <a-typography-paragraph>
          {{ $t("TXT_CODE_812a629e") + displaySocketAddress }}
        </a-typography-paragraph>
        <div>
          <img :src="connectErrorImage" style="width: 100%; height: 110px" />
        </div>
        <a-typography-title :level="5">{{ $t("TXT_CODE_9c95b60f") }}</a-typography-title>
        <a-typography-paragraph>
          <pre style="font-size: 12px"><code>{{ displaySocketError }}</code></pre>

          <div v-if="isXhrPollError" style="font-size: 12px">
            <span> {{ xhrPollErrorReason }}</span>
          </div>
        </a-typography-paragraph>
        <a-typography-paragraph v-if="isXhrPollError">
          <div class="flex" style="gap: 8px; font-size: 12px">
            <span>
              <strong>{{ $t("TXT_CODE_d4c8fb3b") }}</strong>
            </span>
            <a
              href="https://docs.mcsmanager.com/ops/proxy_https.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ $t("TXT_CODE_9b3ce825") }}
            </a>
            <span>|</span>
            <a
              href="https://docs.mcsmanager.com/ops/mcsm_network.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ $t("TXT_CODE_10cc2794") }}
            </a>
          </div>
        </a-typography-paragraph>
        <a-typography-title :level="5">{{ $t("TXT_CODE_f1c96d8a") }}</a-typography-title>
        <a-typography-paragraph>
          <ul>
            <li>
              {{ $t("TXT_CODE_ceba9262") }}
            </li>
            <li>
              {{ $t("TXT_CODE_84099e5") }}
            </li>
            <li>
              {{ $t("TXT_CODE_86ff658a") }}
            </li>
          </ul>
          <div class="flex flex-center">
            <a-typography-link @click="refreshPage">
              {{ $t("TXT_CODE_f8b28901") }}
            </a-typography-link>
          </div>
        </a-typography-paragraph>
      </div>
    </div>
  </div>
</template>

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
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  height: 100%;
  width: 100%;
  min-width: 0;

  .terminal-loading {
    z-index: 12;
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
  }

  .terminal-button-group {
    z-index: 11;
    margin-right: 20px;
    padding-bottom: 50px;
    padding-left: 50px;
    border-radius: 8px;
    color: #fff;

    &:hover {
      ul {
        transition: opacity 0.2s ease;
        opacity: 0.8;
      }
    }

    ul {
      display: flex;
      opacity: 0;

      li {
        cursor: pointer;
        list-style: none;
        padding: 5px;
        margin-left: 5px;
        border-radius: 6px;
        font-size: 20px;

        &:hover {
          background-color: #3e3e3e;
        }
      }
    }
  }

  .terminal-wrapper {
    border: 1px solid var(--card-border-color);
    position: relative;
    overflow: hidden;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    /* 允许纵向滑动用于滚动终端输出；横向留给 xterm 自身，
       同时避免浏览器把纵向手势判成缩放/双击。 */
    touch-action: pan-y;
    background:
      linear-gradient(180deg, rgba(30, 30, 30, 0.98) 0%, rgba(22, 22, 22, 0.98) 100%);
    padding: 12px;
    border-radius: 10px;
    display: flex;
    flex-direction: column;

    .terminal-container {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .terminal-stage {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      min-width: 0;
    }

    margin-bottom: 0;
  }

  .command-input {
    position: relative;
    flex: 0 0 auto;
    z-index: 3;
    width: 100%;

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

  .terminal-design-tip {
    color: rgba(255, 255, 255, 0.584);
    margin: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
}

:deep(.xterm) {
  width: 100% !important;
  height: 100% !important;
}

:deep(.xterm-viewport),
:deep(.xterm-screen) {
  width: 100% !important;
  height: 100% !important;
}

:deep(.xterm .xterm-viewport) {
  /* 手机端滑动滚动终端历史：终端内部滚到底后不要把滚动传给整页，
     否则一滑就变成翻动整个页面。iOS 上再加惯性滚动。 */
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
}

@media (max-width: 992px) {
  .console-wrapper {
    gap: 8px;
    width: 100%;
  }

  .terminal-wrapper {
    padding: 6px;
  }
}
</style>
