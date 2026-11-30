<script setup lang="ts">
import logo from "@/assets/logo.png";
import { useHeaderMenus, type AppMenuEntry } from "@/hooks/useHeaderMenus";
import { useScreen } from "@/hooks/useScreen";
import { t } from "@/lang/i18n";
import { useAppConfigStore } from "@/stores/useAppConfigStore";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { useLayoutContainerStore } from "@/stores/useLayoutContainerStore";
import { DownOutlined, MoreOutlined } from "@ant-design/icons-vue";
import { createReusableTemplate, usePreferredReducedMotion } from "@vueuse/core";
import type { MenuInfo } from "ant-design-vue/es/menu/src/interface";
import { computed, ref, useAttrs, useId, watch } from "vue";
import { useRoute } from "vue-router";
import CardPanel from "./CardPanel.vue";
import GlobalSearch from "./GlobalSearch.vue";

defineOptions({ inheritAttrs: false });

const attrs = useAttrs();
const route = useRoute();
const { containerState } = useLayoutContainerStore();
const { isAdmin } = useAppStateStore();
const { logoImage, handleLogoError } = useAppConfigStore();
const { menus, appMenus, handleToPage } = useHeaderMenus();
const { isPhone } = useScreen();
const reducedMotion = usePreferredReducedMotion();
const [DefineActionMenu, ActionMenu] = createReusableTemplate();

const primaryPaths = computed(() =>
  isAdmin.value ? ["/instances", "/overview", "/customer"] : ["/customer"]
);
const workspacePaths = new Set(["/instances", "/overview", "/customer", "/market"]);
const servicePaths = new Set([
  "/announcements",
  "/collaboration",
  "/collaboration/shared",
  "/collaboration/inbox",
  "/shop"
]);

const primaryRoutes = computed(() =>
  primaryPaths.value.flatMap((path) => menus.value.filter((item) => item.path === path))
);
const routeGroups = computed(() => {
  const routes = menus.value.filter((item) => !primaryPaths.value.includes(item.path));
  const standardRoutes = routes.filter((item) => !item.meta.onlyDisplayEditMode);
  return [
    {
      title: t("NAV_GROUP_CORE"),
      items: standardRoutes.filter((item) => workspacePaths.has(item.path))
    },
    {
      title: t("NAV_GROUP_SERVICE"),
      items: standardRoutes.filter((item) => servicePaths.has(item.path))
    },
    {
      title: t("NAV_GROUP_ADMIN"),
      items: standardRoutes.filter(
        (item) => !workspacePaths.has(item.path) && !servicePaths.has(item.path)
      )
    },
    {
      title: t("TXT_CODE_4eb158da"),
      items: routes.filter((item) => item.meta.onlyDisplayEditMode)
    }
  ].filter((group) => group.items.length);
});

const activePath = computed(() =>
  menus.value.reduce((best, item) => {
    const matches = route.path === item.path || route.path.startsWith(`${item.path}/`);
    return matches && item.path.length > best.length ? item.path : best;
  }, "")
);
const isOverflowActive = computed(
  () => Boolean(activePath.value) && !primaryPaths.value.includes(activePath.value)
);

// If a layout editor resizes below the phone breakpoint, keep the active editing tools reachable.
const availableActions = computed(() =>
  appMenus.value.filter(
    (item) => item.conditions && (!isPhone.value || !item.onlyPC || containerState.isDesignMode)
  )
);
const primaryAction = computed(() =>
  !isPhone.value && containerState.isDesignMode
    ? availableActions.value.find((item) => item.customClass?.includes("nav-button-success"))
    : undefined
);
const secondaryActions = computed(() =>
  availableActions.value.filter((item) => item !== primaryAction.value)
);
const phoneEditRoutes = computed(() =>
  isPhone.value && containerState.isDesignMode
    ? menus.value.filter((item) => item.meta.onlyDisplayEditMode)
    : []
);

type HeaderPopup = "routes" | "actions";
const popupId = useId();
const openPopup = ref<HeaderPopup>();
const routeTrigger = ref<HTMLButtonElement>();
const actionTrigger = ref<HTMLButtonElement>();
const popupElement = (popup: HeaderPopup) => document.getElementById(`${popupId}-${popup}`);

const setPopupOpen = (popup: HeaderPopup, open: boolean) => {
  if (open || openPopup.value === popup) openPopup.value = open ? popup : undefined;
};

const closePopup = (popup: HeaderPopup, restoreFocus: boolean) => {
  setPopupOpen(popup, false);
  if (restoreFocus) (popup === "routes" ? routeTrigger.value : actionTrigger.value)?.focus();
};

const menuItems = (menu: HTMLElement) =>
  Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'));

// Ant's popup becomes visible after alignment. Focus the item as soon as it can receive focus.
let focusFrame = 0;
watch(openPopup, (popup, _, onCleanup) => {
  if (!popup) return;
  const focusDeadline = performance.now() + 500;
  const focusItem = () => {
    const menu = popupElement(popup);
    if (menu?.getClientRects().length) {
      const items = menuItems(menu);
      (items.find((item) => item.hasAttribute("aria-current")) ?? items[0])?.focus();
    } else if (performance.now() < focusDeadline) {
      focusFrame = requestAnimationFrame(focusItem);
    }
  };
  focusFrame = requestAnimationFrame(focusItem);
  onCleanup(() => cancelAnimationFrame(focusFrame));
});

watch([isPhone, () => route.fullPath, () => containerState.isDesignMode], () => {
  openPopup.value = undefined;
});

const onTriggerKeydown = (popup: HeaderPopup, event: KeyboardEvent) => {
  if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (!event.repeat) setPopupOpen(popup, true);
  } else if (openPopup.value === popup && event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePopup(popup, true);
  }
};

const onTriggerFocusout = (popup: HeaderPopup, event: FocusEvent) => {
  const next = event.relatedTarget;
  if (next instanceof Node && !popupElement(popup)?.contains(next)) {
    closePopup(popup, false);
  }
};

const onMenuKeydown = (popup: HeaderPopup, event: KeyboardEvent) => {
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
    }
    closePopup(popup, true);
    return;
  }

  const items = menuItems(event.currentTarget as HTMLElement);
  const index = items.indexOf(event.target as HTMLElement);
  if (index < 0) return;

  switch (event.key) {
    case "ArrowDown":
      items[(index + 1) % items.length].focus();
      break;
    case "ArrowUp":
      items[(index - 1 + items.length) % items.length].focus();
      break;
    case "Home":
      items[0].focus();
      break;
    case "End":
      items[items.length - 1].focus();
      break;
    case " ":
    case "Enter":
      if (!event.repeat) items[index].click();
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
};

const selectRoute = ({ key }: MenuInfo) => {
  closePopup("routes", true);
  handleToPage(String(key));
};

const runAction = (item: AppMenuEntry, option?: string) => {
  if (option !== undefined) {
    item.click(option);
  } else {
    (item.click as () => void)();
  }
};

const selectAction = ({ key }: MenuInfo) => {
  closePopup("actions", true);
  const actionKey = String(key);
  if (actionKey.startsWith("/")) {
    handleToPage(actionKey);
    return;
  }
  const [index, ...option] = actionKey.split(":");
  const item = secondaryActions.value[Number(index)];
  if (item) runAction(item, option.length ? option.join(":") : undefined);
};
</script>

<template>
  <DefineActionMenu>
    <a-dropdown
      v-if="secondaryActions.length || phoneEditRoutes.length"
      :open="openPopup === 'actions'"
      :trigger="['click']"
      :transition-name="reducedMotion === 'reduce' ? '' : undefined"
      placement="bottomRight"
      @open-change="setPopupOpen('actions', $event)"
    >
      <button
        ref="actionTrigger"
        type="button"
        class="nav-button header-action-trigger"
        :aria-label="t('NAV_MORE_ACTIONS')"
        :title="t('NAV_MORE_ACTIONS')"
        aria-haspopup="menu"
        :aria-expanded="openPopup === 'actions'"
        :aria-controls="openPopup === 'actions' ? `${popupId}-actions` : undefined"
        @focusout="onTriggerFocusout('actions', $event)"
        @keydown="onTriggerKeydown('actions', $event)"
      >
        <MoreOutlined aria-hidden="true" />
        <span v-if="!isPhone" class="header-label">{{ t("NAV_MORE_ACTIONS") }}</span>
      </button>
      <template #overlay>
        <a-menu
          :id="`${popupId}-actions`"
          class="header-popup-menu"
          :aria-label="t('NAV_MORE_ACTIONS')"
          @click="selectAction"
          @keydown.capture="onMenuKeydown('actions', $event)"
        >
          <template v-for="(item, index) in secondaryActions" :key="index">
            <a-menu-item-group v-if="item.menus?.length" :title="item.title">
              <a-menu-item v-for="option in item.menus" :key="`${index}:${option.value}`">
                {{ option.title }}
              </a-menu-item>
            </a-menu-item-group>
            <a-menu-item v-else :key="String(index)">
              <template #icon><component :is="item.icon" v-if="item.icon" aria-hidden="true" /></template>
              {{ item.title }}
            </a-menu-item>
          </template>
          <a-menu-item-group v-if="phoneEditRoutes.length" :title="t('TXT_CODE_4eb158da')">
            <a-menu-item
              v-for="item in phoneEditRoutes"
              :key="item.path"
              :aria-current="activePath === item.path ? 'page' : undefined"
            >
              {{ item.name }}
            </a-menu-item>
          </a-menu-item-group>
        </a-menu>
      </template>
    </a-dropdown>
  </DefineActionMenu>

  <header v-if="!isPhone" class="app-header-wrapper" v-bind="attrs">
    <div class="app-header-content">
      <a href="." class="logo">
        <img :src="logoImage || logo" alt="MCSManager" @error="handleLogoError" />
      </a>

      <nav v-if="menus.length" class="header-navigation" :aria-label="t('NAV_GROUP_CORE')">
        <button
          v-for="item in primaryRoutes"
          :key="item.path"
          type="button"
          class="nav-button header-route"
          :class="{ 'nav-button-active': activePath === item.path }"
          :aria-current="activePath === item.path ? 'page' : undefined"
          :title="String(item.name)"
          @click="handleToPage(item.path)"
        >
          <span class="header-label">{{ item.name }}</span>
        </button>

        <a-dropdown
          v-if="routeGroups.length"
          :open="openPopup === 'routes'"
          :trigger="['click']"
          :transition-name="reducedMotion === 'reduce' ? '' : undefined"
          placement="bottomLeft"
          @open-change="setPopupOpen('routes', $event)"
        >
          <button
            ref="routeTrigger"
            type="button"
            class="nav-button header-overflow"
            :class="{ 'header-overflow-current': isOverflowActive }"
            aria-haspopup="menu"
            :aria-expanded="openPopup === 'routes'"
            :aria-controls="openPopup === 'routes' ? `${popupId}-routes` : undefined"
            @focusout="onTriggerFocusout('routes', $event)"
            @keydown="onTriggerKeydown('routes', $event)"
          >
            <span>{{ t("TXT_CODE_f4c9715b") }}</span>
            <DownOutlined aria-hidden="true" />
          </button>
          <template #overlay>
            <a-menu
              :id="`${popupId}-routes`"
              class="header-popup-menu"
              :aria-label="t('TXT_CODE_f4c9715b')"
              :selectable="true"
              :selected-keys="isOverflowActive ? [activePath] : []"
              @click="selectRoute"
              @keydown.capture="onMenuKeydown('routes', $event)"
            >
              <a-menu-item-group v-for="group in routeGroups" :key="group.title" :title="group.title">
                <a-menu-item
                  v-for="item in group.items"
                  :key="item.path"
                  :aria-current="activePath === item.path ? 'page' : undefined"
                >
                  {{ item.name }}
                </a-menu-item>
              </a-menu-item-group>
            </a-menu>
          </template>
        </a-dropdown>
      </nav>

      <div class="header-actions">
        <GlobalSearch />
        <button
          v-if="primaryAction"
          type="button"
          class="nav-button header-primary-action"
          :title="primaryAction.title"
          @click="runAction(primaryAction)"
        >
          <component :is="primaryAction.icon" aria-hidden="true" />
          <span class="header-label">{{ primaryAction.title }}</span>
        </button>
        <ActionMenu />
      </div>
    </div>
  </header>
  <div v-if="!isPhone" class="header-spacer" aria-hidden="true"></div>

  <header v-if="isPhone" class="app-header-content-for-phone" v-bind="attrs">
    <CardPanel class="card-panel" :padding="false">
      <template #body>
        <div class="phone-header-inner">
          <div class="phone-header-row">
            <div class="phone-header-logo">
              <img :src="logoImage || logo" alt="MCSManager" @error="handleLogoError" />
            </div>
            <div class="phone-header-actions">
              <GlobalSearch />
              <ActionMenu />
            </div>
          </div>
        </div>
      </template>
    </CardPanel>
  </header>
</template>

<style lang="scss" scoped>
.app-header-wrapper {
  position: fixed;
  inset: 0 0 auto;
  z-index: 20;
  display: flex;
  justify-content: center;
  background: linear-gradient(135deg, rgba(255, 248, 252, 0.28), rgba(248, 240, 248, 0.2));
  backdrop-filter: saturate(150%) blur(22px);
  -webkit-backdrop-filter: saturate(150%) blur(22px);
  border-bottom: 1px solid rgba(236, 72, 153, 0.1);
  box-shadow: 0 10px 30px rgba(100, 70, 110, 0.06);
  color: var(--app-header-text-color);
}

.app-header-content {
  display: flex;
  align-items: center;
  gap: clamp(10px, 2vw, 24px);
  box-sizing: border-box;
  width: calc(100% - clamp(16px, 4vw, 50px));
  max-width: var(--app-max-width);
  min-width: 0;
}

.app-header-content,
.header-spacer {
  height: 64px;
}

.header-spacer {
  pointer-events: none;
}

.logo {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  border-radius: 8px;
}

.logo img,
.phone-header-logo img {
  display: block;
  width: auto;
  height: 20px;
  max-width: clamp(96px, 13vw, 180px);
  object-fit: contain;
}

.header-navigation,
.header-actions,
.phone-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.header-actions {
  flex: 0 0 auto;
  margin-inline-start: auto;
  padding-inline-start: clamp(6px, 1vw, 12px);
  border-inline-start: 1px solid var(--border-subtle);
}

.nav-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  min-width: 0;
  padding: 0 clamp(8px, 1vw, 14px);
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--app-header-text-color);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 160ms ease, color 160ms ease, transform 120ms ease;

  &:hover,
  &[aria-expanded="true"] {
    background: var(--surface-hover, var(--accent-soft));
  }

  &:active {
    transform: translateY(1px);
  }
}

.nav-button-active,
.header-primary-action {
  background: var(--accent-soft);
  color: var(--accent-primary-hover, var(--accent-primary));
  font-weight: 600;
}

.header-overflow {
  flex: 0 0 auto;

  :deep(.anticon) {
    font-size: 11px;
  }
}

// Keep the trigger understated; only the matching page is selected inside the menu.
.header-overflow-current:not([aria-expanded="true"]) {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.header-action-trigger :deep(.anticon) {
  font-size: 17px;
}

.phone-header-actions .header-action-trigger {
  flex: 0 0 44px;
  width: 44px;
  padding: 0;
}

.header-label {
  min-width: 0;
  max-width: 22ch;
  overflow: hidden;
  text-overflow: ellipsis;
}

.logo:focus-visible,
.nav-button:focus-visible,
.header-popup-menu :deep([role="menuitem"]:focus-visible),
.header-actions :deep(.global-search-trigger:focus-visible),
.phone-header-actions :deep(.global-search-trigger:focus-visible) {
  outline: 2px solid var(--accent-primary-hover, var(--color-primary));
  outline-offset: -2px;
}

.header-popup-menu {
  min-width: min(200px, calc(100vw - 24px));
  max-width: calc(100vw - 24px);
  max-height: min(70vh, calc(100dvh - 76px));
  overflow-y: auto;
  overscroll-behavior: contain;

  :deep([role="menuitem"]) {
    min-height: 44px;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  :deep([aria-current="page"]) {
    background: var(--accent-soft);
    color: var(--accent-primary-hover, var(--accent-primary));
    font-weight: 600;
  }
}

.app-header-content-for-phone {
  position: relative;
  z-index: 30;
  width: 100%;
  padding-top: env(safe-area-inset-top);
  margin-bottom: 14px;
  box-sizing: border-box;
  color: var(--app-header-text-color);

  .card-panel {
    background-color: var(--app-header-bg);
    margin-top: 0;
  }
}

.phone-header-inner {
  padding: 4px 8px;
}

.phone-header-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 3px;
}

.phone-header-logo {
  grid-column: 2;
  pointer-events: none;

  img {
    height: 18px;
    max-width: min(112px, 28vw);
  }
}

.phone-header-actions {
  grid-column: 3;
  justify-content: flex-end;
  gap: 0;
}

.header-actions :deep(.global-search-trigger),
.phone-header-actions :deep(.global-search-trigger) {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
}

@media (max-width: 480px) {
  .app-header-content-for-phone {
    padding-inline: 8px;

    .card-panel {
      border-radius: 12px;
    }
  }

  .phone-header-inner {
    padding-inline: 4px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nav-button,
  .header-popup-menu :deep([role="menuitem"]) {
    transition: none;
  }

  .nav-button:active {
    transform: none;
  }
}
</style>
