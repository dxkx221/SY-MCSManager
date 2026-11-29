import { createHash } from "node:crypto";
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";

import vue from "@vitejs/plugin-vue";
import vueJsx from "@vitejs/plugin-vue-jsx";
import { visualizer } from "rollup-plugin-visualizer";
import { AntDesignVueResolver } from "unplugin-vue-components/resolvers";
import Components from "unplugin-vue-components/vite";
import { defineConfig, type Plugin } from "vite";

const releaseBuild = process.env.MCSM_RELEASE === "1";

/** 语言包文件名前缀 -> 供前端只挑当前语言下载 */
const LANG_CHUNK = /^(ar|de_DE|en_US|es_ES|fr_FR|ja_JP|ko_KR|pt_BR|ru_RU|th_TH|tr_TR|zh_CN|zh_TW)-/;

function collectFiles(dir: string, base: string, out: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, base, out);
    } else {
      out.push(relative(base, full).split(sep).join("/"));
    }
  }
  return out;
}

/**
 * 生成 sw-manifest.json：给 Service Worker 预热用的资源清单。
 * core = 首屏必需（壳 + 样式 + 基础库），deferred = 按需常驻的其余资源。
 */
function staticCacheManifest(): Plugin {
  return {
    name: "mcsm-static-cache-manifest",
    apply: "build",
    closeBundle() {
      const dist = fileURLToPath(new URL("./dist", import.meta.url));
      const files = collectFiles(dist, dist).filter(
        (file) =>
          !file.endsWith(".map") &&
          file !== "sw-manifest.json" &&
          file !== "stats.html" &&
          file !== "sw.js"
      );

      const core: string[] = [];
      const deferred: Array<{ url: string; size: number; lang: string | null }> = [];

      for (const file of files) {
        const url = "/" + file;
        const size = statSync(join(dist, file)).size;
        const isCore =
          file === "index.html" ||
          file.endsWith(".css") ||
          /^assets\/(index|ant|ant-es|vue|lodash)-/.test(file) ||
          /^favicon/.test(file);

        if (isCore) {
          core.push(url);
        } else {
          const name = file.split("/").pop() || file;
          const match = name.match(LANG_CHUNK);
          deferred.push({ url, size, lang: match ? match[1].toLowerCase() : null });
        }
      }

      const version = createHash("sha1")
        .update(JSON.stringify({ core, deferred }))
        .digest("hex")
        .slice(0, 12);

      writeFileSync(
        join(dist, "sw-manifest.json"),
        JSON.stringify({ version, core, deferred }),
        "utf8"
      );
      console.log(
        `\n  sw-manifest.json: core ${core.length} 项 / deferred ${deferred.length} 项 / 版本 ${version}`
      );
    }
  };
}

/**
 * 把首屏关键 chunk 提前到 HTML 里 preload。
 *
 * mount 主包是 main.ts 里的动态 import，浏览器必须先下载并执行入口脚本，
 * 才能发现它；发现之后又要再等它下载完，才知道它静态依赖 ant-es / vue / ant。
 * 这一串"发现-下载-再发现"的瀑布在移动端要白花 100~200 ms。
 *
 * 这里直接把 mount 及其两级静态依赖（连同它们的 CSS）写进 head，
 * 让浏览器一拿到 HTML 就并行开拉。echarts / codemirror / xterm 这些
 * 懒加载的重包不会被带上，因为它们不在 mount 的静态依赖里。
 */
function preloadCriticalChunks(): Plugin {
  return {
    name: "mcsm-preload-critical-chunks",
    apply: "build",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = (ctx as { bundle?: Record<string, any> }).bundle;
        if (!bundle) return html;

        const chunks = new Map<string, any>();
        for (const file of Object.values(bundle) as any[]) {
          if (file.type === "chunk") chunks.set(file.fileName, file);
        }

        const mount = [...chunks.values()].find((chunk) =>
          /^assets\/mount-[\w-]+\.js$/.test(chunk.fileName)
        );
        if (!mount) return html;

        const js = new Set<string>();
        const css = new Set<string>();
        const walk = (chunk: any, depth: number) => {
          if (!chunk || js.has(chunk.fileName)) return;
          js.add(chunk.fileName);
          for (const file of chunk.viteMetadata?.importedCss ?? []) css.add(file);
          if (depth >= 2) return;
          for (const name of chunk.imports ?? []) walk(chunks.get(name), depth + 1);
        };
        walk(mount, 0);

        const tags = [
          ...[...js].map((file) => `<link rel="modulepreload" crossorigin href="./${file}">`),
          ...[...css].map((file) => `<link rel="preload" as="style" href="./${file}">`)
        ]
          // Vite 已经为入口的静态依赖注入过一部分，这里只补缺的，避免重复标签。
          .filter((tag) => !html.includes(tag));
        if (tags.length === 0) return html;

        console.log(
          `\n  preload: 追加 ${tags.length} 个标签（js 候选 ${js.size} / css 候选 ${css.size}，已去重）`
        );
        return html.replace("</head>", `  ${tags.join("\n    ")}\n  </head>`);
      }
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    sourcemap: !releaseBuild,
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      output: {
        manualChunks(path) {
          if (path.includes("node_modules/ant-design-vue/es")) {
            return "ant-es";
          }
          if (path.includes("node_modules/ant-design-vue")) {
            return "ant";
          }
          // ECharts and zrender have circular module dependencies and must stay
          // in the same chunk to preserve their initialization order.
          if (path.includes("node_modules/echarts") || path.includes("node_modules/zrender")) {
            return "echarts";
          }
          if (path.includes("node_modules/lodash")) {
            return "lodash";
          }
          if (path.includes("node_modules/vue") || path.includes("node_modules/@vue")) {
            return "vue";
          }
          if (path.includes("node_modules/@xterm")) {
            return "xterm";
          }
          if (path.includes("node_modules/@codemirror")) {
            return "codemirror";
          }
          if (path.includes("node_modules/monaco")) {
            return "monaco";
          }
          if (path.includes("node_modules/htmlparser2")) {
            return "htmlparser2";
          }
        }
      }
    }
  },
  server: {
    host: true,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://localhost:23333",
        changeOrigin: true,
        ws: true
      },
      "/upload_files": {
        target: "http://localhost:23333",
        changeOrigin: true
      },
      "/socket.io": {
        target: "ws://localhost:23333",
        ws: true
      }
    }
  },

  plugins: [
    vue(),
    vueJsx(),
    Components({
      resolvers: [
        AntDesignVueResolver({
          importStyle: false // css in js
        })
      ]
    }),
    ...(!releaseBuild ? [visualizer({ emitFile: true, filename: "stats.html" })] : []),
    preloadCriticalChunks(),
    staticCacheManifest()
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@languages": fileURLToPath(new URL("../languages", import.meta.url))
    }
  },
  base: "./"
});
