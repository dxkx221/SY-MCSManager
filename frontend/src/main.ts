import { initI18n } from "@/lang/i18n";
import { initLayoutConfig } from "./services/layout";
import { useAppStateStore } from "./stores/useAppStateStore";
import { setAppLoadingError, setLoadingTitle } from "./tools/dom";
import { initIOSViewport } from "./tools/iosViewport";
import { applyPerfLite } from "./tools/perfLite";

/**
 * 部署切换时，旧首页可能去取一个已经被替换掉的分块（或网络瞬断），
 * 表现为 "Failed to fetch dynamically imported module"。
 * 这类错误只需要重新加载一次就能恢复，不应该把用户留在报错页。
 * 用 sessionStorage 记一次标记，避免和 CDN/网络故障形成无限刷新。
 */
const RELOAD_FLAG = "mcsm:chunk-reload";

function reloadOnceForChunkError(): boolean {
  try {
    if (sessionStorage.getItem(RELOAD_FLAG) === "1") return false;
    sessionStorage.setItem(RELOAD_FLAG, "1");
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

function clearChunkReloadFlag() {
  try {
    sessionStorage.removeItem(RELOAD_FLAG);
  } catch {
    // Private mode or storage disabled: nothing to clean up.
  }
}

window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForChunkError()) event.preventDefault();
});

function handleLoadingError(error: any) {
  console.error("Init app error:", error);
  const errorMessage = String(error?.message || error);
  if (errorMessage.toLowerCase().includes("request failed with status code 500")) {
    setAppLoadingError("The backend is currently unavailable, please try again later.");
    return;
  }
  setAppLoadingError(errorMessage);
}

async function initApp() {
  try {
    // 越早越好：需要在首屏布局前就确定 iOS 的视口规则
    initIOSViewport();
    // 低配设备在首屏渲染前就打上降级标记，避免动画先跑一遍再关
    applyPerfLite();

    const { state, updatePanelStatus } = useAppStateStore();
    setLoadingTitle("Initializing Application...");

    // 布局配置和面板状态互不依赖，先一起发出去。
    const layoutTask = initLayoutConfig();

    await updatePanelStatus();
    setLoadingTitle("Initializing Language...");
    // 语言包要等面板状态回来才知道该加载哪种语言，但可以和布局配置并行。
    await Promise.all([initI18n(state.language), layoutTask]);

    setLoadingTitle("Rendering Application...");
    // mount 主包已由 index.html 里的 modulepreload 提前下载好了，这里只是求值。
    // 注意：不能把它提到模块顶层——mount 及其依赖在模块顶层就会访问 i18n.global，
    // 那时 initI18n() 还没创建实例，会直接抛 "Cannot read properties of undefined"。
    const module = await import("./mount");
    await module.mountApp();
    clearChunkReloadFlag();
  } catch (error: any) {
    const message = String(error?.message || error);
    if (/Failed to fetch dynamically imported module|Importing a module script failed|dynamically imported module/i.test(message)) {
      if (reloadOnceForChunkError()) return;
    }
    handleLoadingError(error);
  }
}

initApp();
