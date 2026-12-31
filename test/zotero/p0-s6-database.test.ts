import { assert } from "chai";
import { Z, createPaper, flushNotes, note } from "./_helpers";

/**
 * P0-S6：独立数据库。验证 new Zotero.DBConnection(name) 能否作为插件的独立存储：
 * 与 zotero.sqlite 隔离、事务回滚、重新打开后数据还在、迁移失败能回退、能干净关闭。
 *
 * 本文件还留下一个未关闭的数据库 researchgraph-exit-probe.sqlite，
 * 用于在 Zotero 退出后从外部检查数据是否已落盘（见 scripts/check-exit-probe.mjs）。
 */
describe("P0-S6 独立数据库", function () {
  this.timeout(60000);

  const IOUtils = () => (globalThis as any).IOUtils;
  const dbPath = (name: string) => PathUtils.join(Z().DataDirectory.dir, `${name}.sqlite`);
  const open = (name: string) => new (Z().DBConnection)(name);

  after(async function () {
    await flushNotes();
  });

  describe("隔离与事务", function () {
    let db: any;

    before(async function () {
      db = open("researchgraph-p0");
      await db.queryAsync("CREATE TABLE node (id TEXT PRIMARY KEY, title TEXT NOT NULL)");
    });

    after(async function () {
      await db.closeDatabase(true);
    });

    it("写入独立文件，不进入 zotero.sqlite", async function () {
      await db.queryAsync("INSERT INTO node VALUES (?, ?)", ["n1", "first"]);
      assert.isTrue(await IOUtils().exists(dbPath("researchgraph-p0")));
      assert.isFalse(await Z().DB.tableExists("node"));
      assert.isTrue(await db.tableExists("node"));
    });

    it("连接参数", async function () {
      const pragma = async (name: string) => db.valueQueryAsync(`PRAGMA ${name}`);
      const state = {
        journalMode: await pragma("journal_mode"),
        lockingMode: await pragma("locking_mode"),
        foreignKeys: await pragma("foreign_keys"),
        userVersion: await pragma("user_version"),
        sqlite: await db.valueQueryAsync("SELECT sqlite_version()"),
      };
      note("s6.pragma", state);
      assert.isString(state.journalMode);
    });

    it("事务中抛错时全部回滚", async function () {
      let error: unknown;
      try {
        await db.executeTransaction(async () => {
          await db.queryAsync("INSERT INTO node VALUES ('n2', 'in tx')");
          await db.queryAsync("INSERT INTO node VALUES ('n3', 'in tx')");
          throw new Error("boom");
        });
      } catch (e) {
        error = e;
      }
      assert.match(String(error), /boom/);
      const count = await db.valueQueryAsync(
        "SELECT COUNT(*) FROM node WHERE id IN ('n2', 'n3')",
      );
      assert.strictEqual(count, 0);
      assert.isFalse(db.inTransaction());
    });

    it("违反约束时回滚，错误信息能看到原因", async function () {
      let message = "";
      try {
        await db.executeTransaction(async () => {
          await db.queryAsync("INSERT INTO node VALUES ('n4', 'ok')");
          await db.queryAsync("INSERT INTO node VALUES ('n1', 'duplicate')");
        });
      } catch (e) {
        message = String(e);
      }
      note("s6.constraintError", { message: message.slice(0, 200) });
      assert.match(message, /UNIQUE/);
      assert.strictEqual(await db.valueQueryAsync("SELECT COUNT(*) FROM node WHERE id='n4'"), 0);
    });

    it("并发事务依次执行，不会交错", async function () {
      const order: string[] = [];
      const tx = (name: string) =>
        db.executeTransaction(async () => {
          order.push(`${name}:begin`);
          await Z().Promise.delay(50);
          await db.queryAsync("INSERT INTO node VALUES (?, ?)", [`c-${name}`, name]);
          order.push(`${name}:end`);
        });
      await Promise.all([tx("a"), tx("b")]);
      note("s6.concurrentOrder", order);
      assert.deepEqual(order, ["a:begin", "a:end", "b:begin", "b:end"]);
    });

    it("和 Zotero 主库不共享事务", async function () {
      let paperID = 0;
      try {
        await db.executeTransaction(async () => {
          await db.queryAsync("INSERT INTO node VALUES ('n5', 'with paper')");
          const paper = await createPaper("S6 not atomic");
          paperID = paper.id;
          throw new Error("rollback ours");
        });
      } catch {
        // 预期抛错。
      }
      const count = await db.valueQueryAsync("SELECT COUNT(*) FROM node WHERE id='n5'");
      const paper = await Z().Items.getAsync(paperID);
      note("s6.crossDb", { rgRows: count, paperSurvives: !!paper });
      assert.strictEqual(count, 0, "我们自己的写入回滚");
      assert.isOk(paper, "Zotero 的写入不随之回滚");
    });

    it("查询结果的形状", async function () {
      await db.queryAsync("CREATE TABLE typed (a INTEGER, b TEXT, c REAL, d)");
      await db.queryAsync("INSERT INTO typed VALUES (?, ?, ?, ?)", [1, "x", 1.5, null]);
      const [row] = await db.queryAsync("SELECT a, b, c, d FROM typed");
      let missingColumn = "";
      try {
        void row.nope;
      } catch (e) {
        missingColumn = String(e);
      }
      let undefinedParam = "";
      try {
        await db.queryAsync("INSERT INTO typed (a) VALUES (?)", [undefined]);
      } catch (e) {
        undefinedParam = String(e).slice(0, 120);
      }
      let json = "";
      try {
        json = JSON.stringify(row);
      } catch (e) {
        json = `throws: ${String(e)}`;
      }
      const state = {
        values: [row.a, row.b, row.c, row.d],
        keys: Object.keys(row),
        json,
        missingColumn,
        undefinedParam,
      };
      note("s6.rowShape", state);
      assert.deepEqual(state.values, [1, "x", 1.5, null]);
      assert.isNotEmpty(missingColumn, "读取不存在的列应抛错");
      assert.match(json, /^throws/, "结果行不是普通对象，必须按列名取值后转换");
    });

    it("JSON 函数、外键和全文索引", async function () {
      const json = await db.valueQueryAsync(`SELECT json_extract('{"a":{"b":2}}', '$.a.b')`);
      assert.strictEqual(json, 2);

      await db.queryAsync("CREATE TABLE parent (id TEXT PRIMARY KEY)");
      await db.queryAsync(
        "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id))",
      );
      let foreignKeyEnforced = false;
      try {
        await db.queryAsync("INSERT INTO child VALUES ('x', 'no-such-parent')");
      } catch {
        foreignKeyEnforced = true;
      }

      let fts5 = true;
      try {
        await db.queryAsync("CREATE VIRTUAL TABLE search USING fts5(body)");
      } catch {
        fts5 = false;
      }
      note("s6.features", { foreignKeyEnforced, fts5 });
    });
  });

  describe("重新打开与关闭", function () {
    const NAME = "researchgraph-reopen";

    it("关闭后再打开，已提交的数据还在", async function () {
      const first = open(NAME);
      await first.queryAsync("CREATE TABLE t (v TEXT)");
      await first.queryAsync("INSERT INTO t VALUES ('kept')");
      await first.closeDatabase(true);

      const second = open(NAME);
      assert.strictEqual(await second.valueQueryAsync("SELECT v FROM t"), "kept");
      await second.closeDatabase(true);
    });

    it("永久关闭后再查询会报错，而不是悄悄重开", async function () {
      const db = open(NAME);
      await db.valueQueryAsync("SELECT COUNT(*) FROM t");
      await db.closeDatabase(true);
      let error = "";
      try {
        await db.queryAsync("SELECT 1");
      } catch (e) {
        error = String(e);
      }
      note("s6.queryAfterClose", { error });
      assert.isNotEmpty(error);
    });

    it("关闭后文件没有被占用，可以删除", async function () {
      const walSize = await IOUtils()
        .stat(`${dbPath(NAME)}-wal`)
        .then((s: any) => s.size)
        .catch(() => "absent");
      note("s6.walAfterClose", { walSize });
      await IOUtils().remove(dbPath(NAME));
      assert.isFalse(await IOUtils().exists(dbPath(NAME)));
    });

    // 跳过：这个探针结论已记入 P0 报告（产品只保留一个连接）。它会污染同一进程里之后的用例：
    // 阅读器拖选不再产生选区，插件重新启用时 onStartup 不继续执行。2026-11-05 逐组二分确认，
    // 根因未查明。需要复现时单独运行，不要和其他用例放在同一次测试里。
    it.skip("打开期间文件被占用，第二个连接的表现", async function () {
      const name = "researchgraph-lock";
      const a = open(name);
      await a.queryAsync("CREATE TABLE t (v TEXT)");
      const b = open(name);
      let secondConnection = "ok";
      // 插入成功后计时器还在跑。这里不能让它抛错：比赛已结束，没人接这个 rejection，
      // 它会成为未处理的 Bluebird rejection，干扰之后的用例。
      let settled = false;
      try {
        await Promise.race([
          b.queryAsync("INSERT INTO t VALUES ('from b')").finally(() => {
            settled = true;
          }),
          Z()
            .Promise.delay(5000)
            .then(() => {
              if (!settled) throw new Error("timeout after 5s");
            }),
        ]);
      } catch (e) {
        secondConnection = String(e).slice(0, 160);
      }
      note("s6.secondConnection", { secondConnection });
      await a.closeDatabase(true);
      await b.closeDatabase(true).catch(() => undefined);
    });

    it("留下一个未关闭的数据库，供退出后检查", async function () {
      const db = open("researchgraph-exit-probe");
      await db.queryAsync("CREATE TABLE IF NOT EXISTS t (v TEXT)");
      await db.executeTransaction(async () => {
        await db.queryAsync("INSERT INTO t VALUES ('committed-before-exit')");
      });
      note("s6.exitProbePath", { path: dbPath("researchgraph-exit-probe") });
    });
  });

  describe("迁移", function () {
    const NAME = "researchgraph-migrate";
    type Step = (db: any) => Promise<void>;

    /** 与计划中的迁移逻辑相同：每一步和版本号写在同一个事务里。 */
    async function migrate(db: any, steps: Step[]) {
      const current: number = await db.valueQueryAsync("PRAGMA user_version");
      if (current > steps.length) {
        throw new Error(`database version ${current} is newer than plugin ${steps.length}`);
      }
      for (let version = current; version < steps.length; version++) {
        await db.executeTransaction(async () => {
          await steps[version](db);
          await db.queryAsync(`PRAGMA user_version = ${version + 1}`);
        });
      }
    }

    const v1: Step = async (db) => {
      await db.queryAsync("CREATE TABLE node (id TEXT PRIMARY KEY, title TEXT)");
      await db.queryAsync("INSERT INTO node VALUES ('n1', 'old')");
    };
    const v2: Step = async (db) => {
      await db.queryAsync("ALTER TABLE node ADD COLUMN status TEXT DEFAULT 'draft'");
    };
    const broken: Step = async (db) => {
      await db.queryAsync("CREATE TABLE half_done (id TEXT)");
      await db.queryAsync("UPDATE node SET title = 'changed'");
      throw new Error("migration failed");
    };

    let db: any;
    before(() => {
      db = open(NAME);
    });
    after(async () => {
      await db.closeDatabase(true);
    });

    it("从空库迁移到 v2，旧数据保留", async function () {
      await migrate(db, [v1]);
      assert.strictEqual(await db.valueQueryAsync("PRAGMA user_version"), 1);
      await migrate(db, [v1, v2]);
      assert.strictEqual(await db.valueQueryAsync("PRAGMA user_version"), 2);
      const [row] = await db.queryAsync("SELECT title, status FROM node");
      assert.deepEqual([row.title, row.status], ["old", "draft"]);
    });

    it("重复运行不会重做", async function () {
      await migrate(db, [v1, v2]);
      assert.strictEqual(await db.valueQueryAsync("SELECT COUNT(*) FROM node"), 1);
    });

    it("迁移失败时结构、数据和版本号都回退", async function () {
      let error = "";
      try {
        await migrate(db, [v1, v2, broken]);
      } catch (e) {
        error = String(e);
      }
      assert.match(error, /migration failed/);
      assert.strictEqual(await db.valueQueryAsync("PRAGMA user_version"), 2);
      assert.isFalse(await db.tableExists("half_done"));
      assert.strictEqual(await db.valueQueryAsync("SELECT title FROM node"), "old");
    });

    it("数据库比插件新时拒绝运行", async function () {
      let error = "";
      try {
        await migrate(db, [v1]);
      } catch (e) {
        error = String(e);
      }
      assert.match(error, /newer than plugin/);
    });
  });
});
