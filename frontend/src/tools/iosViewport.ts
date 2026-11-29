/**
 * iOS 视觉视口（软键盘）适配。
 *
 * 为什么单独处理 iOS：
 *   - iOS Safari 弹出软键盘时 **不会** 改变布局视口（layout viewport）的高度，
 *     所以 100vh / 100svh / 100dvh 全都保持不变，页面底部会被键盘整块盖住。
 *   - 唯一可靠的信息来源是 window.visualViewport.height，它在键盘弹出时
 *     确实会缩小。
 *   - Android 的行为相反：键盘弹出时布局视口会直接变小，dvh 已经是对的，
 *     若再叠加 visualViewport 就会"缩两次"。因此这里严格限定 iOS。
 *
 * 做法：
 *   键盘弹出时把 --mcs-vh 设为 visualViewport 高度，键盘收起时移除该变量，
 *   CSS 里所有用到它的地方（应用外壳、终端页）就退回 100dvh，日常观感不变。
 */

const isIOS = (() => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  // iPadOS 13+ 的 UA 伪装成 macOS，只能靠触摸点数区分真 Mac 与 iPad
  const isIPadOS = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || isIPadOS;
})();

/** 可视高度低于窗口高度的这个比例时，认定为键盘已弹出。 */
const KEYBOARD_RATIO = 0.75;

let started = false;

export function initIOSViewport() {
  if (started || !isIOS || typeof window === "undefined") return;
  started = true;

  const html = document.documentElement;
  html.classList.add("is-ios");
  // 从主屏幕图标启动（独立窗口）时没有 Safari 的工具栏，留白规则可以更紧凑
  if ((navigator as unknown as { standalone?: boolean }).standalone) {
    html.classList.add("is-ios-standalone");
  }

  const viewport = window.visualViewport;
  if (!viewport) return;

  let frame = 0;

  const sync = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      // 键盘是否弹出：可视视口明显矮于布局视口
      const keyboardOpen = viewport.height < window.innerHeight * KEYBOARD_RATIO;
      if (keyboardOpen) {
        // 取整避免亚像素抖动导致反复重排
        html.style.setProperty("--mcs-vh", `${Math.round(viewport.height)}px`);
        html.classList.add("is-ios-keyboard");
      } else {
        html.style.removeProperty("--mcs-vh");
        html.classList.remove("is-ios-keyboard");
      }
    });
  };

  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
  // 旋转屏幕后尺寸会先变一次再稳定，补一次同步
  window.addEventListener("orientationchange", () => setTimeout(sync, 250));

  sync();
}
