import type { EntityName, EntityTypes } from "../domain/model";
import type { SqlExecutor, SqlValue } from "./SqlExecutor";

const TIMESTAMP_FIELDS = ["createdAt", "updatedAt", "deletedAt"] as const;

export const TABLES: { [E in EntityName]: { table: string; fields: readonly string[] } } = {
  project: {
    table: "project",
    fields: ["id", "title", "description", "stage", "layers", ...TIMESTAMP_FIELDS],
  },
  node: {
    table: "node",
    fields: [
      "id",
      "projectId",
      "type",
      "title",
      "body",
      "status",
      "provenance",
      "evidenceId",
      "paperLibrary",
      "paperItemKey",
      ...TIMESTAMP_FIELDS,
    ],
  },
  edge: {
    table: "edge",
    fields: [
      "id",
      "projectId",
      "sourceId",
      "targetId",
      "type",
      "rationale",
      "reviewStatus",
      "provenance",
      ...TIMESTAMP_FIELDS,
    ],
  },
  paperLink: {
    table: "paper_link",
    fields: [
      "id",
      "projectId",
      "nodeId",
      "library",
      "itemKey",
      "relation",
      "rationale",
      "reviewStatus",
      "provenance",
      ...TIMESTAMP_FIELDS,
    ],
  },
  evidence: {
    table: "evidence",
    fields: [
      "id",
      "library",
      "itemKey",
      "attachmentKey",
      "annotationKey",
      "pageIndex",
      "pageLabel",
      "quote",
      "finding",
      "population",
      "design",
      "outcome",
      "resultValue",
      "fields",
      "extractedBy",
      "reviewStatus",
      "reviewer",
      ...TIMESTAMP_FIELDS,
    ],
  },
  evidenceLink: {
    table: "evidence_link",
    fields: [
      "id",
      "projectId",
      "evidenceId",
      "nodeId",
      "relation",
      "rationale",
      "reviewedBy",
      "provenance",
      ...TIMESTAMP_FIELDS,
    ],
  },
};

const snake = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function fromRow<E extends EntityName>(entity: E, row: Record<string, SqlValue>): EntityTypes[E] {
  const value: Record<string, SqlValue> = {};
  for (const field of TABLES[entity].fields) value[field] = row[snake(field)] ?? null;
  return value as unknown as EntityTypes[E];
}

/** 按描述表读写实体。所有业务写入都要经过 MutationService，这里不直接对外。 */
export class EntityStore {
  constructor(readonly sql: SqlExecutor) {}

  private columns(entity: EntityName) {
    return TABLES[entity].fields.map(snake);
  }

  async get<E extends EntityName>(entity: E, id: string): Promise<EntityTypes[E] | null> {
    const columns = this.columns(entity);
    const rows = await this.sql.query<Record<string, SqlValue>>(
      `SELECT ${columns.join(", ")} FROM ${TABLES[entity].table} WHERE id = ?`,
      columns,
      [id],
    );
    return rows[0] ? fromRow(entity, rows[0]) : null;
  }

  /** 查询未删除的实体。where 的字段名用 camelCase。 */
  async list<E extends EntityName>(
    entity: E,
    where: Partial<Record<string, SqlValue>> = {},
    { includeDeleted = false } = {},
  ): Promise<EntityTypes[E][]> {
    const columns = this.columns(entity);
    const conditions: string[] = includeDeleted ? [] : ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    for (const [field, value] of Object.entries(where)) {
      conditions.push(`${snake(field)} = ?`);
      params.push(value ?? null);
    }
    const clause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = await this.sql.query<Record<string, SqlValue>>(
      `SELECT ${columns.join(", ")} FROM ${TABLES[entity].table} ${clause} ORDER BY created_at, id`,
      columns,
      params,
    );
    return rows.map((row) => fromRow(entity, row));
  }

  async insert<E extends EntityName>(entity: E, value: EntityTypes[E]): Promise<void> {
    const { table, fields } = TABLES[entity];
    const record = value as unknown as Record<string, SqlValue>;
    await this.sql.run(
      `INSERT INTO ${table} (${fields.map(snake).join(", ")}) VALUES (${fields.map(() => "?").join(", ")})`,
      fields.map((field) => record[field] ?? null),
    );
  }

  /** 整行写回。撤销和重做靠它：行不会被物理删除，所以一定存在。 */
  async write<E extends EntityName>(entity: E, value: EntityTypes[E]): Promise<void> {
    const { table, fields } = TABLES[entity];
    const record = value as unknown as Record<string, SqlValue>;
    const columns = fields.filter((field) => field !== "id");
    await this.sql.run(
      `UPDATE ${table} SET ${columns.map((field) => `${snake(field)} = ?`).join(", ")} WHERE id = ?`,
      [...columns.map((field) => record[field] ?? null), record.id ?? null],
    );
  }
}
