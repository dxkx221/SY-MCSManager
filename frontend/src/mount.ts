import "ant-design-vue/dist/reset.css";
import "@/assets/base.scss";
import "@/assets/tools.scss";
import "@/assets/variables.scss";
import "@/assets/global.scss";
import "@/assets/bg-extend-theme.scss";
import "@/assets/commercial.scss";
import "@/assets/semantic-theme.scss";
import "@/assets/light-theme-refresh.scss";
import "@/assets/workspace-refinement.scss";
import "@/assets/motion.scss";
// 必须最后导入：卡片圆角归一要覆盖前面所有零散的 border-radius 定义
import "@/assets/radius-pass.scss";

import "./initLib";

import { createApp } from "vue";
import { createPinia } from "pinia";

import { router } from "./config/router";
import { getI18nInstance } from "@/lang/i18n";
import App from "./App.vue";

import { userInfoApi } from "./services/apis";
import { useAppStateStore } from "./stores/useAppStateStore";
import { registerStaticWorker, warmStaticCache } from "./tools/staticCache";

window.addEventListener("unhandledrejection", function (event) {
  console.error("Unhandled promise rejection:", event.reason);
});

/**
 * 渲染期出现未捕获异常时，Vue 会把整棵组件树卸载 —— 用户看到的就是"整屏全白，
 * 连顶部栏和悬浮球都不见了"，而且没有任何线索。
 * 这里兜一层：把错误内容直接画在页面上，至少能知道是哪一步炸的。
 */
function showFatalError(error: any, info?: string) {
  try {
    const text =
      "页面渲染出错\n\n" +
      String(error?.stack || error?.message || error) +
      (info ? "\n\n位置：" + info : "");
    let box = document.getElementById("app-fatal-error");
    if (!box) {
      box = document.createElement("pre");
      box.id = "app-fatal-error";
      box.setAttribute(
        "style",
        [
          "position:fixed",
          "inset:0",
          "z-index:99999",
          "margin:0",
          "padding:16px",
          "overflow:auto",
          "background:#fff",
          "color:#c0392b",
          "font:12px/1.5 ui-monospace,Menlo,Consolas,monospace",
          "white-space:pre-wrap",
          "user-select:text",
          "-webkit-user-select:text"
        ].join(";")
      );
      document.body.appendChild(box);
    }
    box.textContent = text;
  } catch (_) {
    // 兜底逻辑自身失败就放弃，避免二次崩溃
  }
}

const { updateUserInfo } = useAppStateStore();

export async function mountApp() {
  // 先挂 Worker：登录页也把外壳缓存住，登录后才有东西可直接预热
  registerStaticWorker();

  try {
    const { execute: reqUserInfo } = userInfoApi();
    const info = await reqUserInfo();
    updateUserInfo(info.value);

    // 已登录：把全站静态资源慢慢搬进本地缓存，之后切页面等同离线读取
    if (info.value?.userName) {
      setTimeout(() => {
        warmStaticCache().catch(() => {});
      }, 1200);
    }
  } catch (err) {
    console.error("Init user info Error:", err);
  } finally {
    const app = createApp(App);
    app.config.errorHandler = (err, _instance, info) => {
      console.error("[Vue render error]", err, info);
      showFatalError(err, info);
    };
    app.use(createPinia());
    app.use(router);
    app.use(getI18nInstance());
    app.mount("#app-mount-point");
  }
}
