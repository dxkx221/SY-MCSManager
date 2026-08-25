<script setup lang="ts">
import {
  useHeaderMenus,
  type SidebarAppDropdownEntry,
  type SidebarEntry
} from "@/hooks/useHeaderMenus";
import { useAppConfigStore } from "@/stores/useAppConfigStore";
import { t } from "@/lang/i18n";
import {
  ApartmentOutlined,
  AppstoreOutlined,
  AuditOutlined,
  InboxOutlined,
  AreaChartOutlined,
  BellOutlined,
  DownOutlined,
  LinkOutlined,
  LoginOutlined,
  MenuOutlined,
  MessageOutlined,
  NotificationOutlined,
  SafetyCertificateOutlined,
  ShareAltOutlined,
  SettingOutlined,
  ShopOutlined,
  ShoppingOutlined,
  TeamOutlined,
  UserOutlined
} from "@ant-design/icons-vue";
import type { Key } from "ant-design-vue/es/table/interface";
import { computed, ref, type Component } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const { sidebarItems, handleToPage } = useHeaderMenus();
const { logoImage, handleLogoError } = useAppConfigStore();

type SidebarContentEntry = Exclude<SidebarEntry, { type: "divider" }>;
type SidebarGroup = {
  id: string;
  title: string;
  entries: SidebarContentEntry[];
};

const COLLAPSED_GROUPS_KEY = "mcsm.sidebar.collapsed-groups";
const servicePaths = new Set([
  "/announcements",
  "/collaboration",
  "/collaboration/shared",
  "/collaboration/inbox",
  "/social",
  "/tickets",
  "/shop"
]);
const corePathOrder = ["/overview", "/customer", "/instances", "/market"];
const corePaths = new Set(corePathOrder);

const readCollapsedGroups = (): Set<string> => {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.filter((value) => typeof value === "string") : []);
  } catch {
    return new Set();
  }
};

const collapsedGroupIds = ref(readCollapsedGroups());

const sortByCoreOrder = (entries: SidebarContentEntry[]): SidebarContentEntry[] => {
  return [...entries].sort((a, b) => {
    const left = a.type === "route" ? corePathOrder.indexOf(a.path) : -1;
    const right = b.type === "route" ? corePathOrder.indexOf(b.path) : -1;
    return left - right;
  });
};

const sidebarGroups = computed((): SidebarGroup[] => {
  const routeEntries = sidebarItems.value.filter(
    (entry): entry is Extract<SidebarContentEntry, { type: "route" }> => entry.type === "route"
  );
  const appEntries = sidebarItems.value.filter(
    (entry): entry is Exclude<SidebarContentEntry, { type: "route" }> =>
      entry.type === "app" || entry.type === "app-dropdown"
  );
  const groups: SidebarGroup[] = [
    {
      id: "core",
      title: t("NAV_GROUP_CORE"),
      entries: sortByCoreOrder(routeEntries.filter((entry) => corePaths.has(entry.path)))
    },
    {
      id: "service",
      title: t("NAV_GROUP_SERVICE"),
      entries: routeEntries.filter((entry) => servicePaths.has(entry.path))
    },
    {
      id: "admin",
      title: t("NAV_GROUP_ADMIN"),
      entries: routeEntries.filter(
        (entry) => !corePaths.has(entry.path) && !servicePaths.has(entry.path)
      )
    },
    { id: "actions", title: t("NAV_GROUP_ACTIONS"), entries: appEntries }
  ];
  return groups.filter((group) => group.entries.length > 0);
});

const routeMenuPaths = computed(() =>
  sidebarItems.value
    .filter((entry): entry is Extract<SidebarContentEntry, { type: "route" }> => entry.type === "route")
    .map((entry) => entry.path)
    .sort((a, b) => b.length - a.length)
);

const activeRoutePath = computed(() => {
  return routeMenuPaths.value.find(
    (path) => route.path === path || (path !== "/" && route.path.startsWith(path + "/"))
  ) ?? "";
});

const isRouteActive = (path: string): boolean => activeRoutePath.value === path;

const routePathIcons: Record<string, Component> = {
  "/instances": AppstoreOutlined,
  "/market": ShopOutlined,
  "/overview": AreaChartOutlined,
  "/users": TeamOutlined,
  "/node": ApartmentOutlined,
  "/settings": SettingOutlined,
  "/customer": UserOutlined,
  "/login": LoginOutlined,
  "/shop": ShoppingOutlined,
  "/announcements": NotificationOutlined,
  "/collaboration": TeamOutlined,
  "/collaboration/shared": ShareAltOutlined,
  "/collaboration/inbox": BellOutlined,
  "/social": MessageOutlined,
  "/tickets": InboxOutlined,
  "/tickets/review": AuditOutlined,
  "/collaboration-admin": SafetyCertificateOutlined,
  "/_open_page": LinkOutlined
};

const getRouteIcon = (path: string): Component => {
  return routePathIcons[path] ?? MenuOutlined;
};

const getItemKey = (entry: SidebarEntry, index: number): string => {
  if (entry.type === "divider") return "sidebar-divider";
  if (entry.type === "route") return entry.path;
  return `app-${index}-${entry.title}`;
};

const onAppDropdownClick = (item: SidebarAppDropdownEntry, info: { key: Key }) => {
  item.click(String(info.key));
};

const isGroupActive = (group: SidebarGroup): boolean =>
  group.entries.some((entry) => entry.type === "route" && isRouteActive(entry.path));

const isGroupOpen = (group: SidebarGroup): boolean =>
  isGroupActive(group) || !collapsedGroupIds.value.has(group.id);

const toggleGroup = (group: SidebarGroup): void => {
  const next = new Set(collapsedGroupIds.value);
  if (next.has(group.id)) next.delete(group.id);
  else next.add(group.id);
  collapsedGroupIds.value = next;
  localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...next]));
};
</script>

<template>
  <aside class="left-sidebar">
    <a href="." class="logo">
      <img class="sidebar-logo-image" :src="logoImage" @error="handleLogoError" />
    </a>
    <nav class="sidebar-menu">
      <section v-for="group in sidebarGroups" :key="group.id" class="sidebar-group">
        <button
          type="button"
          class="sidebar-group-toggle"
          :aria-expanded="isGroupOpen(group)"
          @click="toggleGroup(group)"
        >
          <span>{{ group.title }}</span>
          <DownOutlined class="sidebar-group-chevron" :class="{ 'is-open': isGroupOpen(group) }" />
        </button>
        <div v-show="isGroupOpen(group)" class="sidebar-group-items">
          <template v-for="(entry, index) in group.entries" :key="getItemKey(entry, index)">
            <a
              v-if="entry.type === 'route'"
              class="sidebar-item"
              :class="[entry.customClass, { 'sidebar-item-active': isRouteActive(entry.path) }]"
              @click.prevent="handleToPage(entry.path)"
            >
              <component :is="getRouteIcon(entry.path)" class="sidebar-item-icon" />
              <span class="sidebar-item-text">{{ entry.name }}</span>
            </a>
            <a-dropdown v-else-if="entry.type === 'app-dropdown'" trigger="click" placement="topRight">
              <a class="sidebar-item" @click.prevent>
                <component :is="entry.icon" v-if="entry.icon" class="sidebar-item-icon" />
                <span class="sidebar-item-text">{{ entry.title }}</span>
              </a>
              <template #overlay>
                <a-menu @click="(info) => onAppDropdownClick(entry, info)">
                  <a-menu-item v-for="menu in entry.menus" :key="String(menu.value)">
                    {{ menu.title }}
                  </a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
            <a
              v-else
              class="sidebar-item"
              :class="entry.customClass"
              @click.prevent="entry.click()"
            >
              <component :is="entry.icon" v-if="entry.icon" class="sidebar-item-icon" />
              <span class="sidebar-item-text">{{ entry.title }}</span>
            </a>
          </template>
        </div>
      </section>
    </nav>
  </aside>
</template>

<style lang="scss">
.left-sidebar {
  --sidebar-width: clamp(188px, 15.5vw, 224px);
  --sidebar-inline-padding: clamp(8px, .85vw, 12px);
  --sidebar-item-padding-x: clamp(10px, .9vw, 14px);

  display: flex;
  flex: 0 0 var(--sidebar-width);
  width: var(--sidebar-width);
  height: 100svh;
  height: 100dvh;
  box-sizing: border-box;
  align-self: stretch;
  flex-direction: column;
  padding: clamp(16px, 1.55vw, 22px) var(--sidebar-inline-padding);
  overflow: hidden;
  backdrop-filter: saturate(150%) blur(20px);
  -webkit-backdrop-filter: saturate(150%) blur(20px);
  border-right: 1px solid var(--card-border-color);
  transition: flex-basis .22s ease, width .22s ease, background-color .25s ease, border-color .25s ease;

  .logo {
    display: flex;
    align-items: center;
    height: clamp(38px, 3.1vw, 44px);
    padding: 0 clamp(6px, .75vw, 10px) clamp(14px, 1.7vw, 24px);
    flex-shrink: 0;
    min-width: 0;
  }
  .sidebar-logo-image {
    display: block;
    max-width: min(150px, 100%);
    max-height: 34px;
    object-fit: contain;
  }
  .sidebar-menu { display: flex; flex: 1; flex-direction: column; gap: clamp(5px, .6vw, 8px); padding: 0 2px; overflow-y: auto; overflow-x: hidden; }
  .sidebar-group { display: flex; flex-direction: column; gap: 2px; }
  .sidebar-group-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 32px;
    padding: 5px clamp(8px, .8vw, 10px);
    border: 0;
    background: transparent;
    color: var(--text-tertiary);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .sidebar-group-chevron { font-size: 10px; transition: transform .18s ease; }
  .sidebar-group-chevron.is-open { transform: rotate(180deg); }
  .sidebar-group-items { display: flex; flex-direction: column; gap: 2px; }
  .sidebar-item {
    display: flex;
    align-items: center;
    gap: clamp(8px, .75vw, 10px);
    width: 100%;
    min-width: 0;
    min-height: 38px;
    padding: 8px var(--sidebar-item-padding-x);
    border-radius: 10px;
    color: var(--text-color);
    font-size: clamp(12.5px, .95vw, 13.5px);
    font-weight: 480;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
    transition: color .16s ease, background-color .16s ease, transform .16s ease, box-shadow .2s ease;

    &:active { transform: scale(.985); }
  }
  .sidebar-item-active { font-weight: 600; }
  .sidebar-item-icon { flex-shrink: 0; color: inherit; font-size: 16px; }
  .sidebar-item-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

@media (max-width: 1320px) {
  .left-sidebar {
    --sidebar-width: clamp(176px, 15vw, 198px);
    --sidebar-inline-padding: 8px;
    --sidebar-item-padding-x: 10px;

    .sidebar-item-icon { font-size: 15px; }
    .sidebar-group-toggle { min-height: 30px; font-size: 10.5px; }
    .sidebar-group-items { gap: 1px; }
  }
}
</style>
