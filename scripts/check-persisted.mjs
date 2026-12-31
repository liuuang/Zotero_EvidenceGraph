// 在 npm run test:zotero 结束、Zotero 进程退出之后运行：
// 从外部读取插件数据库，确认 P1 验收写入的数据确实落盘（包括未合并的 WAL）。
// 用法：node scripts/check-persisted.mjs [数据库路径]
import { DatabaseSync } from "node:sqlite";

const path = process.argv[2] ?? ".scaffold/test/data/researchgraph.sqlite";
const db = new DatabaseSync(path, { readOnly: true });

const count = (table, where = "deleted_at IS NULL") =>
  db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;

const project = db
  .prepare("SELECT id, title FROM project WHERE title LIKE '%示例研究%' AND deleted_at IS NULL")
  .get();
if (!project) throw new Error("没有找到 P1 验收项目");

const scope = `project_id = '${project.id}' AND deleted_at IS NULL`;
const result = {
  schemaVersion: db.prepare("PRAGMA user_version").get().user_version,
  project: project.title,
  nodes: count("node", scope),
  edges: count("edge", scope),
  paperLinks: count("paper_link", scope),
  evidenceLinks: count("evidence_link", scope),
  layout: db
    .prepare("SELECT COUNT(*) AS n FROM layout WHERE project_id = ?")
    .get(project.id).n,
  opBatches: db
    .prepare("SELECT COUNT(*) AS n FROM op_batch WHERE project_id = ?")
    .get(project.id).n,
};
console.log(result);

for (const key of ["nodes", "edges", "paperLinks", "evidenceLinks", "layout", "opBatches"]) {
  if (result[key] < 1) throw new Error(`${key} 为空，数据没有落盘`);
}
console.log("OK：Zotero 退出后数据仍在磁盘上");
db.close();
