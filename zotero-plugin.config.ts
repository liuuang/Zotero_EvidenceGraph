import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  xpiName: "research-graph-for-zotero",
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL:
    "https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/release/{{updateJson}}",
  xpiDownloadLink:
    "https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        // Zotero 10 基于 Firefox 140 ESR。
        target: "firefox140",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
      {
        // 工作台界面运行在 iframe 中，单独打包，同时生成 workbench.css。
        entryPoints: ["src/ui/main.tsx"],
        define: {
          "process.env.NODE_ENV": `"production"`,
        },
        bundle: true,
        jsx: "automatic",
        target: "firefox140",
        outfile: ".scaffold/build/addon/content/ui/workbench.js",
      },
    ],
  },

  test: {
    // 开发实例可同时运行，测试服务器使用独立端口。
    prefs: { "extensions.zotero.httpServer.port": 23239 },
    // test/unit 由 vitest 运行；这里只跑需要真实 Zotero 环境的用例。
    // RG_TEST_ENTRIES 可以指定只跑部分文件，调试时省去完整回归的等待。
    entries: process.env.RG_TEST_ENTRIES?.split(",") ?? ["test/zotero"],
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}?.data.initialized`,
  },
});
