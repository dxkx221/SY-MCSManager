import type { Component } from "vue";
import {
  ApartmentOutlined,
  AppstoreOutlined,
  AreaChartOutlined,
  BellOutlined,
  LinkOutlined,
  LoginOutlined,
  MenuOutlined,
  NotificationOutlined,
  SettingOutlined,
  ShareAltOutlined,
  ShopOutlined,
  ShoppingOutlined,
  TeamOutlined,
  UserOutlined
} from "@ant-design/icons-vue";

/**
 * 导航图标表：移动端底部导航球、手机菜单抽屉、侧边栏共用的**唯一**来源。
 *
 * 之前 AppBottomNav 和 AppSidebarMenu 各自复制了一份一模一样的表，而顶部手机菜单
 * 里干脆没有图标（只有纯文字方块）—— 同一个页面在三种导航里的表现不一致，
 * 就是"手机上菜单看着怪"的直接原因。新增页面时也容易漏改其中一处。
 */
export const routePathIcons: Record<string, Component> = {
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
  "/_open_page": LinkOutlined
};

/** 取某个路由对应的导航图标，未登记的路径回落到通用菜单图标 */
export function getRouteIcon(path: string): Component {
  return routePathIcons[path] ?? MenuOutlined;
}
