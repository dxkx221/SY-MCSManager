<script setup lang="ts">
import UploadBubble from "@/components/UploadBubble.vue";
import { useScreen } from "@/hooks/useScreen";
import { useAppConfigStore } from "@/stores/useAppConfigStore";

import { Button, Input, Select, Table } from "ant-design-vue";
import { computed, onMounted } from "vue";
import { RouterView } from "vue-router";
import AppBottomNav from "./components/AppBottomNav.vue";
import AppConfigProvider from "./components/AppConfigProvider.vue";
import AppHeader from "./components/AppHeader.vue";
import AppSidebarMenu from "./components/AppSidebarMenu.vue";
import Breadcrumbs from "./components/Breadcrumbs.vue";
import InputDialogProvider from "./components/InputDialogProvider.vue";
import MyselfInfoDialog from "./components/MyselfInfoDialog.vue";
import AnnouncementDialog from "./components/announcementdialog.vue";
import MobileInstanceActions from "./components/MobileInstanceActions.vue";
import Watermark from "./widgets/Watermark.vue";
import { useAppStateStore } from "./stores/useAppStateStore";
import { useLayoutContainerStore } from "./stores/useLayoutContainerStore";
import { closeAppLoading, setLoadingTitle } from "./tools/dom";
import { useRoute } from "vue-router";
import { nextTick, onBeforeUnmount, ref, watch } from "vue";

const { hasBgImage, initAppTheme, useSidebarLayout } = useAppConfigStore();
const { containerState } = useLayoutContainerStore();
const { state: appState } = useAppStateStore();
const { isPhone } = useScreen();
const route = useRoute();

const GLOBAL_COMPONENTS = [InputDialogProvider, MyselfInfoDialog, UploadBubble, AnnouncementDialog];
const isPageSwitching = ref(false);
let pageSwitchTimer: ReturnType<typeof setTimeout> | undefined;
let pageSwitchReady = false;

[Button, Select, Input, Table].forEach((element) => {
  element.props.size.default = "large";
});

const designModeNavStyle = computed(() => {
  if (!appState.userInfo) return {};
  return {
    zIndex: containerState.isDesignMode ? 997 : 1
  };
});

onMounted(async () => {
  setLoadingTitle("Loading application settings...");
  await initAppTheme();
  closeAppLoading();
  pageSwitchReady = true;
});

watch(
  () => route.fullPath,
  async () => {
    if (!pageSwitchReady) return;
    if (pageSwitchTimer) clearTimeout(pageSwitchTimer);
    isPageSwitching.value = true;
    await nextTick();
    pageSwitchTimer = setTimeout(() => {
      isPageSwitching.value = false;
    }, 180);
  }
);

onBeforeUnmount(() => {
  if (pageSwitchTimer) clearTimeout(pageSwitchTimer);
});
</script>

<template>
  <AppConfigProvider :has-bg-image="hasBgImage">
    <!-- App Container -->
    <div class="global-app-container">
      <AppSidebarMenu v-if="useSidebarLayout" :style="designModeNavStyle" />
      <main
        class="main-content"
        :class="{
          'app-layout-sidebar-only': useSidebarLayout,
          'has-mobile-bottom-nav': isPhone && !useSidebarLayout && Boolean(appState.userInfo)
        }"
        >
        <AppHeader v-if="!useSidebarLayout" :style="designModeNavStyle" />
        <Breadcrumbs v-if="appState.userInfo" />
        <RouterView v-slot="{ Component, route: viewRoute }">
          <Transition name="page-shell-fade" mode="out-in">
            <component :is="Component" :key="viewRoute.fullPath" />
          </Transition>
        </RouterView>
        <Transition name="page-switch-mask">
          <div v-if="isPageSwitching" class="page-switch-loading" aria-live="polite">
            <a-spin size="large" />
            <div class="page-switch-loading__ring"></div>
            <div class="page-switch-loading__text">页面载入中</div>
          </div>
        </Transition>
      </main>
    </div>

    <!-- Mobile Bottom Navigation -->
    <AppBottomNav v-if="isPhone && !useSidebarLayout && appState.userInfo" />
    <MobileInstanceActions />

    <!-- Global Components -->
    <component :is="component" v-for="(component, index) in GLOBAL_COMPONENTS" :key="index" />

    <!-- Watermark -->
    <Watermark />
  </AppConfigProvider>
</template>

<style lang="scss">
.page-shell-fade-enter-active,
.page-shell-fade-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.page-shell-fade-enter-from,
.page-shell-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

.page-switch-mask-enter-active,
.page-switch-mask-leave-active {
  transition: opacity 0.18s ease;
}

.page-switch-mask-enter-from,
.page-switch-mask-leave-to {
  opacity: 0;
}

.page-switch-loading {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: rgba(255, 255, 255, 0.42);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  pointer-events: none;
}

.page-switch-loading__ring {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  border: 1px solid rgba(200, 95, 126, 0.14);
  background: radial-gradient(circle, rgba(200, 95, 126, 0.16), transparent 64%);
  animation: page-switch-breathe 1.8s ease-in-out infinite;
}

.page-switch-loading__text {
  font-size: 13px;
  color: var(--text-primary, var(--text-color));
  letter-spacing: 0;
  animation: page-switch-pulse 1.8s ease-in-out infinite;
}

:global(body.app-dark-theme) .page-switch-loading {
  background: rgba(9, 12, 18, 0.52);
}

@keyframes page-switch-breathe {
  0%,
  100% {
    transform: scale(0.94);
    opacity: 0.55;
  }
  50% {
    transform: scale(1);
    opacity: 1;
  }
}

@keyframes page-switch-pulse {
  0%,
  100% {
    opacity: 0.58;
    transform: translateY(0);
  }
  50% {
    opacity: 1;
    transform: translateY(-1px);
  }
}
</style>
