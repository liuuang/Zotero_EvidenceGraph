import { normalizeParams, type SqlExecutor, type SqlValue } from "./SqlExecutor";

interface ZoteroDb {
  queryAsync(sql: string, params?: SqlValue[]): Promise<Record<string, SqlValue>[]>;
  executeTransaction<T>(fn: () => Promise<T>): Promise<T>;
  closeDatabase(permanent: boolean): Promise<void>;
}

/** Zotero.DBConnection 的适配。全插件只保留一个连接，停用时关闭（P0-S6）。 */
export class ZoteroSqlExecutor implements SqlExecutor {
  private queue: Promise<unknown> = Promise.resolve();
  private inTransaction = false;

  constructor(private readonly db: ZoteroDb) {}

  async run(sql: string, params?: readonly SqlValue[]): Promise<void> {
    await this.waitForTransaction();
    await this.db.queryAsync(sql, normalizeParams(params));
  }

  async query<T>(
    sql: string,
    columns: readonly string[],
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    await this.waitForTransaction();
    const rows = (await this.db.queryAsync(sql, normalizeParams(params))) ?? [];
    return rows.map((row) => {
      const plain: Record<string, SqlValue> = {};
      for (const column of columns) plain[column] = row[column] ?? null;
      return plain as T;
    });
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    // 所有事务入口按顺序执行。事务内部通过 run/query 使用当前连接，不能再开事务。
    // inTransaction 只表示连接已占用，后来到达的独立操作也必须排队。
    const next = this.queue.then(async () => {
      this.inTransaction = true;
      try {
        return await this.db.executeTransaction(fn);
      } finally {
        this.inTransaction = false;
      }
    });
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  close(): Promise<void> {
    return this.db.closeDatabase(true);
  }

  /** 事务中的 run/query 复用连接；独立业务写入必须通过 transaction 排队。 */
  private async waitForTransaction(): Promise<void> {
    if (!this.inTransaction) await this.queue;
  }
}
