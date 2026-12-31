import { writeFileSync } from "node:fs";
// zotero-plugin-scaffold 的测试运行器需要浏览器版 chai.js，默认从 chaijs.com 下载。
// 这里用已安装的 chai 生成到它的缓存位置，让 Zotero 测试不依赖该网站能否访问。
import { buildSync } from "esbuild";

buildSync({
  entryPoints: ["node_modules/chai/index.js"],
  bundle: true,
  format: "iife",
  globalName: "chai",
  target: "firefox140",
  outfile: ".scaffold/cache/chai.js",
  logLevel: "error",
});

// Zotero 的进程环境可能没有继承终端 PATH，记录本轮运行器使用的 Node。
writeFileSync(".scaffold/cache/test-node-path.json", JSON.stringify(process.execPath));
