/**
 * 静态资源常驻（Service Worker 预热）
 *
 * 用户登录后，在空闲时间把构建产物逐批写进 Cache Storage：
 * 之后切页面、二次打开都是从本地读，网络只负责 /api。
 *
 * 设计要点：
 *  - 只在生产环境启用，开发环境直接跳过。
 *  - 全部走 requestIdleCallback + 小批量，不抢占首屏带宽/主线程。
 *  - 按 manifest 的 version 记录进度，下次登录从中断处续传。
 *  - 只下载当前语言的语言包，跳过其余 8 个（省约 3.7 MB）。
 *  - 省流量模式 / 2G 网络下跳过超大 chunk。
 */

type DeferredEntry = {
  url: string;
  size: number;
  lang: string | null;
};

type SwManifest = {
  version: string;
  core: string[];
  deferred: DeferredEntry[];
};

const MANIFEST_URL = "/sw-manifest.json";
const PROGRESS_PREFIX = "mcsm-sw-warm:";
const BATCH_SIZE = 3;
const IDLE_TIMEOUT = 900;
const BIG_FILE = 2.5 * 1024 * 1024;
const READY_TIMEOUT = 15000;

let warmStarted = false;
let swReady: Promise<ServiceWorker | null> | null = null;

const now = () => Date.now();

function idle(delay = IDLE_TIMEOUT): Promise<void> {
  return new Promise((resolve) => {
    const go = () => (delay > 0 ? setTimeout(resolve, delay) : resolve());
    const ric = (globalThis as any).requestIdleCallback;
    if (typeof ric === "function") {
      ric(() => go(), { timeout: delay + 500 });
    } else {
      setTimeout(resolve, delay + 50);
    }
  });
}

function weakDevice(): boolean {
  try {
    const cores = navigator.hardwareConcurrency || 8;
    const mem = (navigator as any).deviceMemory ?? 8;
    return cores <= 4 || mem <= 4;
  } catch (err) {
    return false;
  }
}

function connectionInfo(): { saveData: boolean; slow: boolean } {
  const conn = (navigator as any).connection || {};
  const type = String(conn.effectiveType || "");
  return {
    saveData: Boolean(conn.saveData),
    slow: type === "slow-2g" || type === "2g" || type === "3g"
  };
}

function currentLang(): string {
  try {
    const raw =
      localStorage.getItem("lang") ||
      localStorage.getItem("language") ||
      document.documentElement.lang ||
      navigator.language ||
      "zh_cn";
    return String(raw).replace("-", "_").toLowerCase();
  } catch (err) {
    return "zh_cn";
  }
}

/** 等在用的 Service Worker 就绪，超时返回 null 而不是无限挂起 */
function waitForWorker(): Promise<ServiceWorker | null> {
  if (swReady) return swReady;
  swReady = new Promise((resolve) => {
    if (!("serviceWorker" in navigator)) return resolve(null);
    let settled = false;
    const done = (value: ServiceWorker | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    setTimeout(() => done(navigator.serviceWorker.controller), READY_TIMEOUT);
    navigator.serviceWorker.ready.then((reg) => done(reg.active)).catch(() => done(null));
  });
  return swReady;
}

function readProgress(version: string): number {
  try {
    const raw = localStorage.getItem(PROGRESS_PREFIX + version);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (err) {
    return 0;
  }
}

function writeProgress(version: string, index: number) {
  try {
    localStorage.setItem(PROGRESS_PREFIX + version, String(index));
  } catch (err) {
    /* ignore */
  }
}

/** 给 SW 发一条消息并等它回执（带超时，绝不卡住调用方） */
function postToWorker(
  worker: ServiceWorker,
  message: any,
  expect: string,
  timeout = 20000
): Promise<any> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: any) => {
      if (settled) return;
      settled = true;
      navigator.serviceWorker.removeEventListener("message", onMessage as any);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === expect) finish(event.data);
    };
    navigator.serviceWorker.addEventListener("message", onMessage as any);
    setTimeout(() => finish(null), timeout);
    try {
      worker.postMessage(message);
    } catch (err) {
      finish(null);
    }
  });
}

/** 注册 Worker（幂等，登录页也会注册，先把壳缓存住） */
export function registerStaticWorker() {
  if (import.meta.env.DEV) return;
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  try {
    navigator.serviceWorker
      .register("/sw.js", {
        scope: "/",
        // 让浏览器绕过 HTTP 缓存校验 Worker 脚本，发版后立刻生效
        updateViaCache: "none"
      })
      .catch((err) => {
        console.warn("[static-cache] register failed:", err?.message || err);
      });
  } catch (err) {
    /* ignore */
  }
}

/** 按 manifest 顺序排出下载队列：外壳 -> 首屏 -> 当前语言/主逻辑 -> 其余小文件优先 */
function buildQueue(manifest: SwManifest): string[] {
  const lang = currentLang();
  const { saveData, slow } = connectionInfo();

  // 外壳（index.html / /）在 install 阶段已钉住，这里跳过
  const core = (manifest.core || []).filter(
    (url) => url !== "/index.html" && url !== "/" && !/\.map$/.test(url)
  );

  const deferred: DeferredEntry[] = [];
  for (const entry of manifest.deferred || []) {
    // 只下当前语言的包，其它 8 个语言包直接跳过
    if (entry.lang && entry.lang.toLowerCase() !== lang) continue;
    // 省流量 / 弱网时跳过超大 chunk（echarts、monaco 这类）
    if ((saveData || slow) && entry.size > BIG_FILE) continue;
    if (/\.map$/.test(entry.url)) continue;
    deferred.push(entry);
  }

  const rank = (entry: DeferredEntry) => {
    if (entry.lang) return 0; // 当前语言包，首屏渲染就要用
    if (/^\/assets\/mount-/.test(entry.url)) return 1; // 应用主逻辑，进任何页面都要
    return 2;
  };
  deferred.sort((a, b) => {
    const byRank = rank(a) - rank(b);
    return byRank !== 0 ? byRank : a.size - b.size;
  });

  return [...core, ...deferred.map((entry) => entry.url)];
}

/**
 * 登录后调用：把全站静态资源一点点搬进缓存。
 * 已经下完的版本会立刻返回，不会重复下载。
 */
export async function warmStaticCache() {
  if (import.meta.env.DEV || warmStarted) return;
  warmStarted = true;

  if (!("serviceWorker" in navigator) || !("caches" in window)) return;

  // 低配设备（<=4 核 / <=4GB）不做后台预热：
  // 预热要下载并缓存全部构建产物，在弱机上会和交互抢 CPU 与带宽，反而更卡。
  if (weakDevice()) return;

  let manifest: SwManifest;
  try {
    const res = await fetch(MANIFEST_URL, { cache: "no-store" });
    if (!res.ok) return;
    manifest = await res.json();
  } catch (err) {
    return;
  }
  if (!manifest?.version || !Array.isArray(manifest.deferred)) return;

  const queue = buildQueue(manifest);
  if (queue.length === 0) return;

  const startAt = Math.min(readProgress(manifest.version), queue.length);
  if (startAt >= queue.length) {
    console.info("[static-cache] 已是最新缓存版本", manifest.version);
    return;
  }

  const worker = await waitForWorker();
  if (!worker) return;

  const startedAt = now();
  let index = startAt;
  let cached = 0;
  let failed = 0;

  while (index < queue.length) {
    const batch = queue.slice(index, index + BATCH_SIZE);
    const result = await postToWorker(worker, { type: "CACHE_URLS", urls: batch }, "WARM_BATCH_DONE");
    if (!result) {
      // Worker 没回执（可能正在重启），下一批继续试
      index += batch.length;
    } else {
      cached += Number(result.ok || 0);
      failed += Number(result.failed || 0);
      index += batch.length;
    }
    writeProgress(manifest.version, index);
    await idle();
  }

  const seconds = ((now() - startedAt) / 1000).toFixed(1);
  console.info(
    `[static-cache] 静态资源已常驻 ${cached} 项（失败 ${failed} 项），耗时 ${seconds}s，版本 ${manifest.version}`
  );
}
