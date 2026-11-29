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
import { computed, h, nextTick, onActivated, onMounted, onUnmounted, ref } from "vue";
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
  shellObserver?.disconnect();
  shellObserver = undefined;
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("orientationchange", onViewportChange);
  // 离开页面时务必清掉全屏标记，否则浮动按钮会一直不显示
  document.body.classList.remove("mcs-term-immersive");
});

// ---- 手机端终端可用高度：运行时实测，不靠视口估算 ----
// 原来用 calc(100dvh - 104px)，但真实外壳是「顶部 header + 底部导航 72px」，
// 减得不够就会比可见区域高出一截，终端底部露在屏幕外，用户只能看到一部分，
// 观感就是"终端很小"。这里直接向滚动容器索取真实可用高度，绕开不同机型、
// 不同浏览器工具栏、安全区、以及页面上方其他卡片带来的差异。
const shellRef = ref<HTMLElement>();
let shellObserver: ResizeObserver | undefined;

// 诊断开关：URL 带 ?termdebug=1 时，在页面角落显示真实测量值。
// 用于在没有真机调试环境时定位"终端偏小"，比反复估算可靠。
const isTermDebug =
  typeof window !== "undefined" && window.location.search.includes("termdebug");
const termDebugInfo = ref("");

const syncShellHeight = () => {
  const el = shellRef.value;
  if (!el) return;
  const scroller = el.closest(".main-content") as HTMLElement | null;
  if (!scroller) return;
  const cs = getComputedStyle(scroller);
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  // 加回 scrollTop：rect 是相对视口的，滚动时会变；换成"相对内容区顶部"的
  // 静态偏移，避免用户滚动后测量值漂移。
  const topGap = Math.max(
    0,
    el.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop
  );
  const avail = Math.floor(scroller.clientHeight - padBottom - topGap);
  if (avail >= 200) {
    el.style.setProperty("--mcs-term-h", avail + "px");
  }
  if (isTermDebug) {
    const rect = (s: string) => {
      const e = el.querySelector(s) as HTMLElement | null;
      return e ? Math.round(e.getBoundingClientRect().height) : -1;
    };
    // 定位用：确认浏览器实际加载的是哪个 Terminal 分块。
    // 如果这里显示的不是最新分块，说明页面还是旧代码，需要强制刷新。
    const chunk =
      (performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((n) => /\/assets\/Terminal-[0-9a-f]+\.js/.test(n))
        .pop() || "")
        .split("/")
        .pop() || "-";
    // 方向键过滤是否对这个实例生效（web_shell 是唯一保留方向键的类型）
    const instType = String(terminalHook.state.value?.config?.type || "(空)");
    const navFilter = instType === "universal/web_shell" ? "关" : "开";
    termDebugInfo.value = [
      `分块 ${chunk}`,
      `类型 ${instType}`,
      `方向键过滤 ${navFilter}`,
      `视口 ${window.innerWidth}x${window.innerHeight}`,
      `dvh ${window.visualViewport ? Math.round(window.visualViewport.height) : "-"}`,
      `滚动容器高 ${scroller.clientHeight}`,
      `底部内边距 ${Math.round(padBottom)}`,
      `上方占位 ${Math.round(topGap)}`,
      `→ 可用 ${avail}`,
      `页头 ${rect(".terminal-page-header")}`,
      `信息条 ${rect(".terminal-page-meta")}`,
      `终端区 ${rect(".terminal-page-console")}`
    ].join(" · ");
  }
};

const watchShellHeight = () => {
  const el = shellRef.value;
  if (!el || typeof ResizeObserver === "undefined" || shellObserver) return;
  const scroller = el.closest(".main-content") as HTMLElement | null;
  if (!scroller) return;
  shellObserver = new ResizeObserver(() => syncShellHeight());
  shellObserver.observe(scroller);
  shellObserver.observe(el.parentElement || el);
};

const onViewportChange = () => syncShellHeight();

// 手机端全屏模式：把页头、信息条和右下角浮动按钮全部让出来，
// 终端直接铺满整屏。默认关闭，由用户按需切换，避免动到常规布局。
const isImmersive = ref(false);
const toggleImmersive = () => {
  isImmersive.value = !isImmersive.value;
  document.body.classList.toggle("mcs-term-immersive", isImmersive.value);
  void nextTick(() => syncShellHeight());
};

onMounted(async () => {
  void loadTerminalMarquee();
  await nextTick();
  syncShellHeight();
  watchShellHeight();
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("orientationchange", onViewportChange);
  // 字体、实例信息、性能标签都可能在首帧之后才撑开高度，补两拍重新量
  window.setTimeout(syncShellHeight, 300);
  window.setTimeout(syncShellHeight, 1200);
});

// 布局卡片会被 KeepAlive 缓存，只靠 onMounted 拉一次会导致：管理员在「设置」里
// 把跑马灯关掉之后回到终端页，公告栏仍然按旧值渲染、继续占高度（表现为"关了还压着"）。
// 每次页面被激活时重新取一次，保证开关立即生效。
onActivated(() => {
  void loadTerminalMarquee();
  void nextTick(() => {
    syncShellHeight();
    watchShellHeight();
  });
});
</script>

<template>
  <!-- Terminal Page View -->
  <div
    v-if="innerTerminalType"
    ref="shellRef"
    class="terminal-page-shell"
    :class="{ 'terminal-page-shell--immersive': isImmersive }"
  >
    <div class="terminal-page-header">
      <div class="terminal-page-header__left">
        <a-typography-title class="terminal-page-title mb-0" :level="4">
          <CloudServerOutlined />
          <span class="ml-6"> {{ getInstanceName }} </span>
          <a-button
            size="small"
            type="text"
            :title="t('TXT_CODE_c83551f5')"
            :aria-label="t('TXT_CODE_c83551f5')"
            @click="openRenameDialog"
          >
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

        <a-button
          v-if="isPhone"
          class="terminal-page-action"
          @click="toggleImmersive"
        >
          {{ isImmersive ? "退出全屏" : "全屏" }}
        </a-button>

        <a-dropdown v-if="isPhone">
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
    <div v-if="isTermDebug" class="term-debug">{{ termDebugInfo }}</div>
    <!-- 全屏模式下页头被隐藏，这里提供一个固定的退出按钮 -->
    <button
      v-if="isPhone && isImmersive"
      class="term-exit-fs"
      type="button"
      @click="toggleImmersive"
    >
      退出全屏
    </button>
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
      <div class="terminal-page-shell terminal-page-shell--embedded" ref="shellRef">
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

  // 两个子元素都是条件渲染（公告栏看 content、性能标签看 cards.length），
  // 而外层壳子是无条件存在的。子元素全部隐藏后，这里只剩 padding + border
  // + 白色背景，在手机上就是那条去不掉的「白条」，还会继续压低终端。
  // 判定为没有任何元素子节点时整块收起；:empty 兼容老浏览器（注释节点不计入），
  // :has 兜住外层还残留空白节点的情况。
  &:empty,
  &:not(:has(> *)) {
    display: none;
  }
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

/* ?termdebug=1 时的诊断浮层，平时不渲染 */
.term-debug {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 9999;
  padding: 7px 10px;
  border-radius: 9px;
  background: rgba(0, 0, 0, 0.84);
  color: #9be7a0;
  font: 11px/1.5 ui-monospace, Consolas, monospace;
  word-break: break-all;
  pointer-events: none;
}

/* 全屏模式：页头与信息条让位，终端铺满整屏。
   注意：这里不能用 position: fixed —— 这套 UI 大量使用 backdrop-filter
   （毛玻璃），带该属性的祖先会成为 fixed 元素的包含块，导致"全屏"被
   限制在那张卡片里而不是铺满屏幕。改为普通流内布局 + 隐藏应用外壳，
   由 dvh 直接撑满，规避该问题。 */
.terminal-page-shell--immersive {
  position: relative;
  z-index: 950;
  height: calc(100vh - 2px);
  height: calc(100dvh - 2px);
  /* iOS 键盘弹出时 --mcs-vh 会被覆写成 visualViewport 高度（dvh 不随键盘变化），
     否则全屏终端会被键盘盖住底部。未弹出时等价于 100dvh，行为不变。 */
  height: calc(var(--mcs-vh, 100dvh) - 2px);
  min-height: 0;
  padding: 0;
  gap: 0;
  border-radius: 0;
  background: #000;

  .terminal-page-header,
  .terminal-page-meta {
    display: none;
  }

  .terminal-page-console {
    height: 100%;
    min-height: 0;
  }

  /* 全屏时去掉终端外框的内边距和外边距，这几像素也别浪费 */
  .terminal-wrapper {
    padding: 0;
    margin-bottom: 0;
    border: 0;
    border-radius: 0;
  }
}

.term-exit-fs {
  position: absolute;
  top: calc(6px + env(safe-area-inset-top, 0px));
  right: 10px;
  z-index: 960;
  padding: 6px 13px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 9px;
  background: rgba(0, 0, 0, 0.62);
  color: #e5e7eb;
  font-size: 12.5px;
  backdrop-filter: blur(8px);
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
    // 保持原有观感（视口估算）。运行时实测值 --mcs-term-h 只用于诊断显示，
    // 不再驱动高度：实测值等于"真正可见的区域"，比估算值小，用户会感觉终端变小。
    // 想要更大请用全屏模式。
    height: calc(100vh - 104px);
    height: calc(100dvh - 104px);
    /* 键盘弹出时按 visualViewport 高度收缩（iOS 的 dvh 不跟随键盘），
       未弹出时等于原来的 100dvh，观感不变。
       另外扣掉 iOS 安全区：开启 viewport-fit=cover 后顶栏会为刘海/灵动岛
       额外增加 env(safe-area-inset-top)，底部导航预留也含 inset-bottom，
       不扣的话终端会比可见区域高出一截、底部被推到底导航后面。
       非 iOS 上两个 env() 均为 0，与原值完全一致。 */
    height: calc(
      var(--mcs-vh, 100dvh) - 104px - env(safe-area-inset-top, 0px) -
        env(safe-area-inset-bottom, 0px)
    );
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

<style lang="scss">
/* 全局生效（不能 scoped）：终端进入全屏时把应用外壳让出来，
   避免顶栏、左右边距、底部浮动按钮占位继续压缩终端。
   标记由 Terminal.vue 挂在 body 上，离开页面时会移除。 */
body.mcs-term-immersive {
  .app-header-wrapper {
    display: none !important;
  }

  .global-app-container {
    margin: 0 !important;
  }

  .main-content {
    padding-bottom: 0 !important;
  }

  .fab-container,
  .fab-backdrop {
    display: none !important;
  }
}
</style>
