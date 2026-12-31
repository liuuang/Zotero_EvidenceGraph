import { DatabaseSync } from "node:sqlite";
import { normalizeParams, type SqlExecutor, type SqlValue } from "../../src/storage/SqlExecutor";
import { runMigrations } from "../../src/storage/migrations";
import { EntityStore } from "../../src/storage/tables";
import { MutationService } from "../../src/services/MutationService";
import { GraphRepository } from "../../src/services/GraphRepository";
import { BackupService } from "../../src/services/BackupService";
import { VersionService } from "../../src/services/VersionService";

/** 用 node:sqlite 跑真实 SQL，行为和 Zotero 的 SQLite 尽量一致。 */
export class NodeSqlExecutor implements SqlExecutor {
  readonly db = new DatabaseSync(":memory:");
  private queue: Promise<unknown> = Promise.resolve();
  private inTransaction = false;

  async run(sql: string, params?: readonly SqlValue[]): Promise<void> {
    this.db.prepare(sql).run(...normalizeParams(params));
  }

  async query<T>(
    sql: string,
    columns: readonly string[],
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const rows = this.db.prepare(sql).all(...normalizeParams(params)) as Record<
      string,
      SqlValue
    >[];
    return rows.map((row) => {
      const plain: Record<string, SqlValue> = {};
      for (const column of columns) plain[column] = row[column] ?? null;
      return plain as T;
    });
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inTransaction) return fn();
    const next = this.queue.then(async () => {
      this.db.exec("BEGIN");
      this.inTransaction = true;
      try {
        const value = await fn();
        this.db.exec("COMMIT");
        return value;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      } finally {
        this.inTransaction = false;
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export async function createEnv() {
  const sql = new NodeSqlExecutor();
  await runMigrations(sql);
  let clock = 1000;
  let counter = 0;
  const now = () => ++clock;
  const newId = () => `id-${++counter}`;
  const store = new EntityStore(sql);
  const mutation = new MutationService({ store, newId, now });
  const repository = new GraphRepository(store, now);
  const backup = new BackupService({ store, repository, mutation, newId, now });
  const versions = new VersionService({ store, repository, mutation, now });
  return { sql, store, mutation, repository, backup, versions, now, newId };
}

export type Env = Awaited<ReturnType<typeof createEnv>>;

/** 建一个项目，再加一个根节点，大部分用例的起点。 */
export async function seedProject(env: Env) {
  const { ids } = await env.mutation.apply(
    [
      { kind: "project.create", value: { id: "p1", title: "项目" } },
      {
        kind: "node.create",
        value: { id: "q", projectId: "p1", type: "Question", title: "问题" },
      },
    ],
    { projectId: "p1" },
  );
  return ids;
}
