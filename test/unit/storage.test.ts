import { describe, expect, it } from "vitest";
import {
  DatabaseTooNewError,
  MIGRATIONS,
  getUserVersion,
  runMigrations,
} from "../../src/storage/migrations";
import { normalizeParams } from "../../src/storage/SqlExecutor";
import { NodeSqlExecutor } from "./_helpers";

describe("迁移", () => {
  it("可以从空库升级，重复执行不会重做", async () => {
    const sql = new NodeSqlExecutor();
    expect(await getUserVersion(sql)).toBe(0);
    await runMigrations(sql);
    expect(await getUserVersion(sql)).toBe(MIGRATIONS.length);
    await runMigrations(sql);
    expect(await getUserVersion(sql)).toBe(MIGRATIONS.length);
    const tables = await sql.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'node'",
      ["name"],
    );
    expect(tables).toHaveLength(1);
  });

  it("依赖并入条件：连线和固定连接面翻方向，关联只改名", async () => {
    const sql = new NodeSqlExecutor();
    await sql.run("CREATE TABLE edge (id TEXT, source_id TEXT, target_id TEXT, type TEXT)");
    await sql.run("CREATE TABLE edge_anchor (edge_key TEXT, source_side TEXT, target_side TEXT)");
    await sql.run("CREATE TABLE paper_link (id TEXT, relation TEXT)");
    await sql.run("CREATE TABLE evidence_link (id TEXT, relation TEXT)");
    await sql.run("INSERT INTO edge VALUES ('d', 'a', 'b', 'depends_on'), ('s', 'a', 'b', 'supports')");
    await sql.run("INSERT INTO edge_anchor VALUES ('edge:d', 'top', 'left'), ('edge:s', 'top', 'left')");
    await sql.run("INSERT INTO paper_link VALUES ('p', 'depends_on')");
    await sql.run("INSERT INTO evidence_link VALUES ('e', 'depends_on')");
    for (const statement of MIGRATIONS[5]!) await sql.run(statement);
    expect(await sql.query("SELECT id, source_id, target_id, type FROM edge ORDER BY id", ["id", "source_id", "target_id", "type"])).toEqual([
      { id: "d", source_id: "b", target_id: "a", type: "qualifies" },
      { id: "s", source_id: "a", target_id: "b", type: "supports" },
    ]);
    expect(await sql.query("SELECT edge_key, source_side, target_side FROM edge_anchor ORDER BY edge_key", ["edge_key", "source_side", "target_side"])).toEqual([
      { edge_key: "edge:d", source_side: "left", target_side: "top" },
      { edge_key: "edge:s", source_side: "top", target_side: "left" },
    ]);
    expect(await sql.query("SELECT relation FROM paper_link", ["relation"])).toEqual([{ relation: "qualifies" }]);
    expect(await sql.query("SELECT relation FROM evidence_link", ["relation"])).toEqual([{ relation: "qualifies" }]);
  });

  it("旧节点类型并入新的五类", async () => {
    const sql = new NodeSqlExecutor();
    await sql.run("CREATE TABLE node (id TEXT, type TEXT)");
    await sql.run(
      "INSERT INTO node VALUES ('h', 'Hypothesis'), ('c', 'Claim'), ('d', 'Decision'), ('t', 'Task'), ('e', 'EvidenceTopic'), ('i', 'Idea')",
    );
    for (const statement of MIGRATIONS[6]!) await sql.run(statement);
    expect(await sql.query("SELECT id, type FROM node ORDER BY id", ["id", "type"])).toEqual([
      { id: "c", type: "Idea" },
      { id: "d", type: "Idea" },
      { id: "e", type: "Concept" },
      { id: "h", type: "Idea" },
      { id: "i", type: "Idea" },
      { id: "t", type: "Method" },
    ]);
  });

  it("失败时结构和版本号都回退", async () => {
    const sql = new NodeSqlExecutor();
    const broken = [["CREATE TABLE a (x)"], ["CREATE TABLE b (x)", "NOT VALID SQL"]];
    await expect(runMigrations(sql, broken)).rejects.toThrow();
    expect(await getUserVersion(sql)).toBe(1);
    const tables = await sql.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b')",
      ["name"],
    );
    expect(tables.map((t) => t.name)).toEqual(["a"]);
  });

  it("数据库比插件新时拒绝运行", async () => {
    const sql = new NodeSqlExecutor();
    await sql.run(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    await expect(runMigrations(sql)).rejects.toBeInstanceOf(DatabaseTooNewError);
  });

  it("undefined 参数转成 null", () => {
    expect(normalizeParams(["a", undefined, 1, null])).toEqual(["a", null, 1, null]);
  });
});
