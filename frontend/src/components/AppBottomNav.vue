<script setup lang="ts">
import { getRouteIcon } from "@/config/navIcons";
import { useHeaderMenus } from "@/hooks/useHeaderMenus";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { t } from "@/lang/i18n";
import { CaretUpOutlined } from "@ant-design/icons-vue";
import { computed } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const { menus, handleToPage } = useHeaderMenus();

const { isAdmin } = useAppStateStore();
const items = computed(() =>
  menus.value.filter((item) => !item.meta.onlyDisplayEditMode)
);
const tabs = computed(() => {
  const priority = isAdmin.value
    ? ["/instances", "/users", "/node", "/settings"]
    : ["/customer", "/instances", "/market", "/overview"];
  const promoted = priority.flatMap((path) => items.value.filter((item) => item.path === path));
  return [...promoted, ...items.value.filter((item) => !priority.includes(item.path))].slice(0, 4);
});

const overflow = computed(() =>
  items.value.filter((item) => !tabs.value.some((tab) => tab.path === item.path))
);

const activePath = computed(() =>
  items.value.reduce((best, item) => {
    const matches = route.path === item.path || route.path.startsWith(item.path + "/");
    return matches && item.path.length > best.length ? item.path : best;
  }, "")
);
const isActive = (path: string) => activePath.value === path;
</script>

<template>
  <nav v-if="tabs.length" class="mobile-tabbar" :aria-label="t('TXT_CODE_SETTINGS_LAYOUT_SIDEBAR_POSITION_TITLE')">
    <button
      v-for="tab in tabs"
      type="button"
      :key="tab.path"
      class="mobile-tabbar__item"
      :class="{ 'mobile-tabbar__item--active': isActive(tab.path) }"
      :aria-current="isActive(tab.path) ? 'page' : undefined"
      @click="handleToPage(tab.path)"
    >
      <component :is="getRouteIcon(tab.path)" class="mobile-tabbar__icon" />
      <span class="mobile-tabbar__label">{{ tab.name }}</span>
    </button>

    <a-dropdown v-if="overflow.length > 0" placement="topRight" :trigger="['click']">
      <button
        type="button"
        class="mobile-tabbar__item"
        :class="{ 'mobile-tabbar__item--active': overflow.some((item) => isActive(item.path)) }"
        :aria-label="t('NAV_MORE_ACTIONS')"
      >
        <CaretUpOutlined class="mobile-tabbar__icon" />
        <span class="mobile-tabbar__label">{{ t("NAV_MORE_ACTIONS") }}</span>
      </button>
      <template #overlay>
        <a-menu @click="(e: any) => handleToPage(String(e.key))">
          <a-menu-item v-for="item in overflow" :key="item.path" :aria-current="isActive(item.path) ? 'page' : undefined">
            {{ item.name }}
          </a-menu-item>
        </a-menu>
      </template>
    </a-dropdown>
  </nav>
</template>

<style lang="scss" scoped>
.mobile-tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1000;
  display: flex;
  align-items: stretch;
  justify-content: space-around;
  gap: 2px;
  padding: 6px 6px calc(6px + env(safe-area-inset-bottom));
  background: color-mix(in srgb, var(--surface-card) 92%, transparent);
  backdrop-filter: saturate(160%) blur(18px);
  -webkit-backdrop-filter: saturate(160%) blur(18px);
  border-top: 1px solid var(--border-subtle, var(--card-border-color, rgba(0, 0, 0, 0.06)));
  box-shadow: 0 -6px 20px rgba(60, 40, 70, 0.06);
}

.mobile-tabbar__item {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 44px;
  padding: 6px 2px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-secondary, var(--text-color, #666));
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: color 0.18s ease, background-color 0.18s ease;
}

.mobile-tabbar__item--active {
  color: var(--accent-primary);
  background: var(--accent-soft, rgba(216, 87, 145, 0.1));
}

.mobile-tabbar__icon {
  font-size: 20px;
  line-height: 1;
}

.mobile-tabbar__label {
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 11px;
  line-height: 1.2;
}
</style>
