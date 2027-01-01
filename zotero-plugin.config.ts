import { copyFile } from "node:fs/promises";
import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

const locale = process.env.ZOTERO_PACKAGE_LOCALE;
if (locale && locale !== "zh-CN" && locale !== "en-US") {
  throw new Error("ZOTERO_PACKAGE_LOCALE must be zh-CN or en-US");
}
const dist = locale ? `.scaffold/build-${locale}` : ".scaffold/build";
const editionDefine = { __editionLocale__: JSON.stringify(locale || null) };
const manifest = locale ? `update-${locale}.json` : "{{updateJson}}";

export default defineConfig({
  source: ["src", "addon"],
  dist,
  name: locale === "zh-CN" ? "Zotero 证据图谱" : pkg.config.addonName,
  xpiName: locale ? `research-graph-for-zotero-${locale}` : "research-graph-for-zotero",
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL:
    `https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/release/${manifest}`,
  xpiDownloadLink:
    "https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      addonName: locale === "zh-CN" ? "Zotero 证据图谱" : pkg.config.addonName,
      author: pkg.author,
      description: locale === "en-US" ? "Connect research ideas, Zotero references, and evidence in one graph" :
        locale === "zh-CN" ? "将研究思路、Zotero 文献和证据组织成可追溯图谱" : pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    hooks: {
      async "build:copyAssets"() {
        if (!locale) return;
        // Zotero-native preferences and item panes resolve Fluent using the host locale.
        const alternate = locale === "zh-CN" ? "en-US" : "zh-CN";
        await copyFile(`${dist}/addon/locale/${locale}/addon.ftl`,
          `${dist}/addon/locale/${alternate}/addon.ftl`);
      },
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          ...editionDefine,
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        // Zotero 10 基于 Firefox 140 ESR。
        target: "firefox140",
        outfile: `${dist}/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
      {
        // 工作台界面运行在 iframe 中，单独打包，同时生成 workbench.css。
        entryPoints: ["src/ui/main.tsx"],
        define: {
          ...editionDefine,
          "process.env.NODE_ENV": `"production"`,
        },
        bundle: true,
        jsx: "automatic",
        target: "firefox140",
        outfile: `${dist}/addon/content/ui/workbench.js`,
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
