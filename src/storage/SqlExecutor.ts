/**
 * 存储层只依赖这个接口：真实环境用 Zotero.DBConnection，单元测试用 node:sqlite。
 * P0-S6 发现 Zotero 的结果行不是普通对象，所以 query 要明确传入列名，返回普通对象。
 */
export type SqlValue = string | number | null;

export interface SqlExecutor {
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  query<T = Record<string, SqlValue>>(
    sql: string,
    columns: readonly string[],
    params?: readonly SqlValue[],
  ): Promise<T[]>;
  /** 并发调用依次执行；抛错时全部回滚。 */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** 可选字段写入前统一把 undefined 转成 null：Zotero 的参数不接受 undefined。 */
export function normalizeParams(params: readonly unknown[] = []): SqlValue[] {
  return params.map((value) => (value === undefined ? null : (value as SqlValue)));
}
