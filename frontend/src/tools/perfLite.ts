/**
 * 低配设备自动降级。
 *
 * 目标：**静态外观完全不变**，只关掉过渡/动画与平滑滚动。
 * 老机器（4 核以下 / 4GB 内存以下）上，动画和毛玻璃重绘是主要的掉帧来源，
 * 关掉它们能让滚动和切页顺滑很多，而颜色、圆角、布局、玻璃质感都保持原样。
 */
export function isWeakDevice(): boolean {
  try {
    const cores = navigator.hardwareConcurrency || 8;
    const mem = (navigator as any).deviceMemory ?? 8;
    const saveData = Boolean((navigator as any).connection?.saveData);
    return cores <= 4 || mem <= 4 || saveData;
  } catch (err) {
    return false;
  }
}

export function applyPerfLite(): void {
  if (!isWeakDevice()) return;
  document.documentElement.classList.add("perf-lite");
}
