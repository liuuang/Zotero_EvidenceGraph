// P0-S6：Zotero 退出后，从外部读取测试留下的未关闭数据库，确认已提交的数据确实落盘。
// 用法：npm run test:zotero 之后运行 node scripts/check-exit-probe.mjs
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dataDir = ".scaffold/test/data";
const path = join(dataDir, "researchgraph-exit-probe.sqlite");

for (const name of readdirSync(dataDir)) {
  if (name.startsWith("researchgraph-exit-probe")) {
    console.log(name, statSync(join(dataDir, name)).size);
  }
}

const db = new DatabaseSync(path, { readOnly: true });
const rows = db.prepare("SELECT v FROM t").all();
db.close();
console.log("rows:", JSON.stringify(rows));

if (!rows.some((row) => row.v === "committed-before-exit")) {
  console.error("committed row is missing");
  process.exit(1);
}
