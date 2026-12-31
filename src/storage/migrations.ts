import type { SqlExecutor } from "./SqlExecutor";

const TIMESTAMPS = `
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER`;

/** 编号迁移。数据库结构只能通过这里修改；已发布的迁移不再改动，只追加。 */
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE project (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      stage TEXT NOT NULL,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE evidence (
      id TEXT PRIMARY KEY,
      library TEXT NOT NULL,
      item_key TEXT NOT NULL,
      attachment_key TEXT,
      annotation_key TEXT,
      page_index INTEGER,
      page_label TEXT,
      quote TEXT NOT NULL,
      finding TEXT NOT NULL,
      population TEXT NOT NULL,
      design TEXT NOT NULL,
      outcome TEXT NOT NULL,
      result_value TEXT NOT NULL,
      extracted_by TEXT NOT NULL,
      review_status TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE node (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES project(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      provenance TEXT NOT NULL,
      evidence_id TEXT REFERENCES evidence(id),
      paper_library TEXT,
      paper_item_key TEXT,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE edge (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES project(id),
      source_id TEXT NOT NULL REFERENCES node(id),
      target_id TEXT NOT NULL REFERENCES node(id),
      type TEXT NOT NULL,
      rationale TEXT NOT NULL,
      review_status TEXT NOT NULL,
      provenance TEXT NOT NULL,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE paper_link (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES project(id),
      node_id TEXT NOT NULL REFERENCES node(id),
      library TEXT NOT NULL,
      item_key TEXT NOT NULL,
      relation TEXT NOT NULL,
      rationale TEXT NOT NULL,
      review_status TEXT NOT NULL,
      provenance TEXT NOT NULL,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE evidence_link (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES project(id),
      evidence_id TEXT NOT NULL REFERENCES evidence(id),
      node_id TEXT NOT NULL REFERENCES node(id),
      relation TEXT NOT NULL,
      rationale TEXT NOT NULL,
      reviewed_by TEXT NOT NULL,
      provenance TEXT NOT NULL,
      ${TIMESTAMPS}
    )`,
    `CREATE TABLE paper_ref (
      library TEXT NOT NULL,
      item_key TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (library, item_key)
    )`,
    `CREATE TABLE layout (
      project_id TEXT NOT NULL REFERENCES project(id),
      node_id TEXT NOT NULL REFERENCES node(id),
      x REAL NOT NULL,
      y REAL NOT NULL,
      PRIMARY KEY (project_id, node_id)
    )`,
    `CREATE TABLE op_batch (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      reason TEXT NOT NULL,
      at INTEGER NOT NULL,
      reverts INTEGER REFERENCES op_batch(id),
      reverted_by INTEGER REFERENCES op_batch(id)
    )`,
    `CREATE TABLE op_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES op_batch(id),
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT
    )`,
    "CREATE INDEX idx_node_project ON node(project_id)",
    "CREATE INDEX idx_edge_project ON edge(project_id)",
    "CREATE INDEX idx_paper_link_project ON paper_link(project_id)",
    "CREATE INDEX idx_paper_link_paper ON paper_link(library, item_key)",
    "CREATE INDEX idx_evidence_paper ON evidence(library, item_key)",
    "CREATE INDEX idx_evidence_link_project ON evidence_link(project_id)",
    "CREATE INDEX idx_evidence_link_evidence ON evidence_link(evidence_id)",
    "CREATE INDEX idx_op_batch_project ON op_batch(project_id)",
    "CREATE INDEX idx_op_log_batch ON op_log(batch_id)",
  ],
  [
    `CREATE TABLE version_commit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES project(id),
      batch_id INTEGER NOT NULL REFERENCES op_batch(id),
      message TEXT NOT NULL,
      frozen INTEGER NOT NULL,
      author TEXT NOT NULL,
      at INTEGER NOT NULL,
      layout_json TEXT NOT NULL
    )`,
    "CREATE INDEX idx_version_commit_project ON version_commit(project_id)",
  ],
  [
    // 和 layout 一样只是显示偏好，不进操作历史。edge_key 是画布连线的 ID，可以指向任何一种关系。
    `CREATE TABLE edge_anchor (
      project_id TEXT NOT NULL REFERENCES project(id),
      edge_key TEXT NOT NULL,
      source_side TEXT,
      target_side TEXT,
      PRIMARY KEY (project_id, edge_key)
    )`,
  ],
  [
    // 证据的自定义字段（证据等级等），用户在设置里定义；值存成 JSON 对象 {字段 ID: 值}。
    `ALTER TABLE evidence ADD COLUMN fields TEXT NOT NULL DEFAULT '{}'`,
  ],
  [
    `ALTER TABLE project ADD COLUMN layers TEXT NOT NULL DEFAULT '{}'`,
    `CREATE TABLE layer_layout (
      project_id TEXT NOT NULL REFERENCES project(id), layer_id TEXT NOT NULL,
      node_id TEXT NOT NULL REFERENCES node(id), x REAL NOT NULL, y REAL NOT NULL,
      PRIMARY KEY(project_id, layer_id, node_id)
    )`,
  ],
  [
    // “依赖”并入“条件”：A 依赖 B 就是 B 是 A 的条件，方向翻过来。固定的连接面跟着对调，要先于翻转连线。
    `UPDATE edge_anchor SET source_side = target_side, target_side = source_side
      WHERE edge_key IN (SELECT 'edge:' || id FROM edge WHERE type = 'depends_on')`,
    `UPDATE edge SET source_id = target_id, target_id = source_id, type = 'qualifies' WHERE type = 'depends_on'`,
    `UPDATE paper_link SET relation = 'qualifies' WHERE relation = 'depends_on'`,
    `UPDATE evidence_link SET relation = 'qualifies' WHERE relation = 'depends_on'`,
  ],
  [
    // 节点类型压缩成五类：假设、主张、决策并入想法；任务并入行动；证据主题并入概念。
    `UPDATE node SET type = 'Idea' WHERE type IN ('Hypothesis', 'Claim', 'Decision')`,
    `UPDATE node SET type = 'Method' WHERE type = 'Task'`,
    `UPDATE node SET type = 'Concept' WHERE type = 'EvidenceTopic'`,
  ],
  [
    // 节点位置也进入操作历史。整批位置变动和同批实体修改放在一个批次里，撤销时一起恢复。
    `ALTER TABLE op_batch ADD COLUMN layout_change_json TEXT`,
  ],
];

export class DatabaseTooNewError extends Error {
  override name = "DatabaseTooNewError";
  constructor(
    readonly found: number,
    readonly supported: number,
  ) {
    super(`Database version ${found} is newer than supported version ${supported}`);
  }
}

export async function getUserVersion(sql: SqlExecutor): Promise<number> {
  const [row] = await sql.query<{ user_version: number }>("PRAGMA user_version", [
    "user_version",
  ]);
  return row?.user_version ?? 0;
}

/**
 * 从当前版本升级到最新。每步与版本号在同一事务：失败时结构、数据和版本号一起回退。
 * 数据库比插件新时拒绝运行，避免旧代码写坏新数据。
 */
export async function runMigrations(
  sql: SqlExecutor,
  migrations: readonly (readonly string[])[] = MIGRATIONS,
): Promise<number> {
  const current = await getUserVersion(sql);
  if (current > migrations.length) {
    throw new DatabaseTooNewError(current, migrations.length);
  }
  for (let version = current; version < migrations.length; version++) {
    await sql.transaction(async () => {
      for (const statement of migrations[version]!) await sql.run(statement);
      await sql.run(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return migrations.length;
}
