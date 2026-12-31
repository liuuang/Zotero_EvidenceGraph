import { expect, it, vi } from "vitest";
import { ZoteroSqlExecutor } from "../../src/storage/ZoteroSqlExecutor";

it("并发事务串行执行，事务内部读写不等待自己", async () => {
  let active = 0;
  let maximum = 0;
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const query = vi.fn(async () => []);
  const db = {
    queryAsync: query,
    executeTransaction: async <T>(fn: () => Promise<T>): Promise<T> => {
      active++;
      maximum = Math.max(maximum, active);
      try {
        return await fn();
      } finally {
        active--;
      }
    },
    closeDatabase: vi.fn(async () => undefined),
  };
  const sql = new ZoteroSqlExecutor(db as never);

  const first = sql.transaction(async () => {
    await sql.run("UPDATE first");
    await firstGate;
    return 1;
  });
  const second = sql.transaction(async () => {
    await sql.run("UPDATE second");
    return 2;
  });

  await Promise.resolve();
  expect(active).toBe(1);
  releaseFirst();
  await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
  expect(maximum).toBe(1);
  expect(query).toHaveBeenNthCalledWith(1, "UPDATE first", []);
  expect(query).toHaveBeenNthCalledWith(2, "UPDATE second", []);
});

it("事务外的查询等待队列中的事务结束", async () => {
  let finish!: () => void;
  const transactionGate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const callbacks: string[] = [];
  const db = {
    queryAsync: vi.fn(async () => {
      callbacks.push("read");
      return [];
    }),
    executeTransaction: async <T>(fn: () => Promise<T>): Promise<T> => {
      await transactionGate;
      callbacks.push("transaction");
      return await fn();
    },
    closeDatabase: vi.fn(async () => undefined),
  };
  const sql = new ZoteroSqlExecutor(db as never);

  const transaction = sql.transaction(async () => 1);
  const read = sql.query("SELECT 1", ["value"]);
  await Promise.resolve();
  expect(callbacks).toEqual([]);
  finish();
  await Promise.all([transaction, read]);
  expect(callbacks).toEqual(["transaction", "read"]);
});

it.each([false, true])(
  "运行中的事务结束后才执行后来到达的事务，首个事务失败=%s",
  async (failFirst) => {
    let releaseFirst!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const events: string[] = [];
    const sql = new ZoteroSqlExecutor({
      queryAsync: async (statement) => {
        events.push(statement);
        return [];
      },
      executeTransaction: async <T>(fn: () => Promise<T>): Promise<T> => {
        events.push("begin");
        try {
          const result = await fn();
          events.push("commit");
          return result;
        } catch (error) {
          events.push("rollback");
          throw error;
        }
      },
      closeDatabase: async () => undefined,
    });

    const first = sql.transaction(async () => {
      await sql.run("first");
      markStarted();
      await gate;
      if (failFirst) throw new Error("first failed");
      return "first done";
    });
    const firstResult = first.catch((error: Error) => error.message);
    await started;
    const second = sql.transaction(async () => {
      await sql.run("second");
      return "second done";
    });
    // Flush the awaiting run/query continuation while the first transaction still owns the connection.
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["begin", "first"]);

    releaseFirst();
    await expect(firstResult).resolves.toBe(failFirst ? "first failed" : "first done");
    await expect(second).resolves.toBe("second done");
    expect(events).toEqual([
      "begin",
      "first",
      failFirst ? "rollback" : "commit",
      "begin",
      "second",
      "commit",
    ]);
  },
);
