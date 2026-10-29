// global configuration initialization

import SystemConfig from "./entity/setting";
import StorageSystem from "./common/system_storage";
import { i18next } from "./i18n";
import { v4 } from "uuid";
let systemConfig: SystemConfig | null = null;

// System persistence configuration table
export function initSystemConfig() {
  systemConfig = StorageSystem.load("SystemConfig", SystemConfig, "config");
  if (!systemConfig) {
    systemConfig = new SystemConfig();
    StorageSystem.store("SystemConfig", "config", systemConfig);
  }
  if (systemConfig.language) i18next.changeLanguage(systemConfig.language);
  // 多前端共享会话：密钥与 Cookie 名必须在首次启动时生成并持久化，
  // 否则每次启动都会重新随机，进程重启即全员掉线，多进程之间也无法共享登录态。
  if (!systemConfig.sessionSecret) {
    systemConfig.sessionSecret = `${v4()}${v4()}`;
    saveSystemConfig(systemConfig);
  }
  if (!systemConfig.sessionKey) {
    systemConfig.sessionKey = `mcsm_${v4().replace(/-/g, "").slice(0, 16)}`;
    saveSystemConfig(systemConfig);
  }
  if (!systemConfig.panelId) {
    systemConfig.panelId = v4();
    saveSystemConfig(systemConfig);
  }
}

export function saveSystemConfig(_systemConfig: SystemConfig) {
  StorageSystem.store("SystemConfig", "config", _systemConfig);
}

export { systemConfig };
