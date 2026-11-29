/* eslint-disable no-restricted-globals */
/**
 * MCSManager 静态资源常驻 Worker
 *
 * 目标：用户登录后，前端把构建产物逐批写入 Cache Storage；
 * 之后任何页面切换、二次打开都直接命中本地缓存，等同“原生常驻”。
 *
 * 约定：
 *  - /api/、/socket.io、/upload_files 一律不缓存（动态数据、鉴权、文件流）。
 *  - /assets/* 是带 hash 的不可变文件，cache-first。
 *  - 页面导航（navigate）走 network-first，断网回退缓存的 index.html。
 *  - sw.js / sw-manifest.json 永不走缓存，保证版本可控。
 */

const CACHE_PREFIX = "mcszy-static-";
const CORE_FALLBACK = [
  "/",
  "/index.html",
  "/favicon-32.png"
];

let resolvedCacheName = "";

function manifestUrl() {
  return new URL("sw-manifest.json", self.registration.scope).href;
}

async function fetchManifest() {
  const res = await fetch(manifestUrl(), { cache: "no-store" });
  if (!res.ok) throw new Error("manifest " + res.status);
  return res.json();
}

/** 当前应使用的缓存桶名：优先沿用已存在的，其次按 manifest 版本生成 */
async function getCacheName() {
  if (resolvedCacheName) return resolvedCacheName;
  try {
    const keys = (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX));
    if (keys.length > 0) {
      keys.sort();
      resolvedCacheName = keys[keys.length - 1];
      return resolvedCacheName;
    }
  } catch (err) {
    /* ignore */
  }
  try {
    const manifest = await fetchManifest();
    resolvedCacheName = CACHE_PREFIX + manifest.version;
  } catch (err) {
    resolvedCacheName = CACHE_PREFIX + "fallback";
  }
  return resolvedCacheName;
}

function toRequest(url) {
  // cache: "reload" 确保拿到的是网络真实内容，不受 HTTP 缓存影响
  return new Request(url, { cache: "reload", credentials: "same-origin" });
}

/** 把一批 URL 写入缓存，逐个回报结果，便于页面侧统计进度 */
async function cacheUrls(urls, done) {
  const cacheName = await getCacheName();
  const cache = await caches.open(cacheName);
  let ok = 0;
  let failed = 0;

  for (const url of urls) {
    try {
      const hit = await cache.match(url);
      if (!hit) {
        const res = await fetch(toRequest(url));
        if (res && res.ok && res.type === "basic") {
          await cache.put(url, res);
        } else {
          failed++;
          continue;
        }
      }
      ok++;
    } catch (err) {
      failed++;
    }
    if (done) {
      done.postMessage({ type: "WARM_PROGRESS", url, ok, failed });
    }
  }
  return { ok, failed };
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const manifest = await fetchManifest();
        resolvedCacheName = CACHE_PREFIX + manifest.version;
      } catch (err) {
        /* 拿不到 manifest 也允许安装，后续 warm 会补 */
        resolvedCacheName = CACHE_PREFIX + "fallback";
      }
      // 安装阶段只钉住外壳（几 KB），其余资源交给登录后的闲时预热，
      // 避免首次打开就和首屏抢带宽。
      try {
        const cache = await caches.open(resolvedCacheName);
        await Promise.allSettled(
          ["/index.html", "/"].map(async (url) => {
            const res = await fetch(toRequest(url));
            if (res && res.ok) await cache.put(url, res);
          })
        );
      } catch (err) {
        /* ignore */
      }
      self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = await getCacheName();
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== keep)
            .map((k) => caches.delete(k))
        );
      } catch (err) {
        /* ignore */
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  const source = event.source;

  if (data.type === "PING") {
    if (source) source.postMessage({ type: "PONG", cacheName: resolvedCacheName });
    return;
  }

  if (data.type === "CACHE_URLS" && Array.isArray(data.urls) && data.urls.length > 0) {
    event.waitUntil(
      (async () => {
        const result = await cacheUrls(data.urls, source);
        if (source) source.postMessage({ type: "WARM_BATCH_DONE", ...result, total: data.urls.length });
      })()
    );
    return;
  }

  if (data.type === "CACHE_STATS") {
    event.waitUntil(
      (async () => {
        const name = await getCacheName();
        const cache = await caches.open(name);
        const keys = await cache.keys();
        if (source) source.postMessage({ type: "CACHE_STATS", cacheName: name, count: keys.length });
      })()
    );
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  const path = url.pathname;

  // 动态接口、实时连接、文件传输：完全不介入
  if (
    path.startsWith("/api/") ||
    path.startsWith("/socket.io") ||
    path.startsWith("/upload_files")
  ) {
    return;
  }

  // 版本控制文件：永远直连
  if (path === "/sw.js" || path === "/sw-manifest.json") return;

  // 页面导航：network-first，失败回退缓存的壳
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) {
            const cache = await caches.open(await getCacheName());
            cache.put("/index.html", fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch (err) {
          const cache = await caches.open(await getCacheName());
          const shell = (await cache.match("/index.html")) || (await cache.match("/"));
          return shell || Response.error();
        }
      })()
    );
    return;
  }

  // 静态资源：cache-first + 回填
  event.respondWith(
    (async () => {
      const cache = await caches.open(await getCacheName());
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === "basic") {
          cache.put(req, res.clone()).catch(() => {});
        }
        return res;
      } catch (err) {
        const fallback = await cache.match(req, { ignoreSearch: true });
        return fallback || Response.error();
      }
    })()
  );
});
