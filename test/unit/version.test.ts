import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_VERSION, diffVersions, toCsv } from "../../src/domain/version";
import { MIGRATIONS, getUserVersion, runMigrations } from "../../src/storage/migrations";
import { NodeSqlExecutor, createEnv, seedProject, type Env } from "./_helpers";

const P = { projectId: "p1" };
const PAPER = { library: "u", itemKey: "A" } as const;
let env: Env;

const latest = async () => (await env.mutation.history("p1")).entries[0]!.batchId;
const titles = async () =>
  (await env.repository.getGraph("p1"))!.nodes.map((node) => node.title).sort();

beforeEach(async () => {
  env = await createEnv();
  await seedProject(env);
});

describe("迁移", () => {
  it("从第一版数据库升级，原有数据还在", async () => {
    const sql = new NodeSqlExecutor();
    await runMigrations(sql, MIGRATIONS.slice(0, 1));
    await sql.run(
      "INSERT INTO project (id, title, description, stage, created_at, updated_at) VALUES ('old', '旧项目', '', '', 1, 1)",
    );
    await runMigrations(sql);
    expect(await getUserVersion(sql)).toBe(MIGRATIONS.length);
    const rows = await sql.query<{ title: string }>("SELECT title FROM project", ["title"]);
    expect(rows).toEqual([{ title: "旧项目" }]);
    await expect(
      sql.query("SELECT id FROM version_commit", ["id"]),
    ).resolves.toEqual([]);
  });
});

describe("某个版本的内容", () => {
  it("能还原每一批操作结束时的状态，当前内容不受影响", async () => {
    const v1 = await latest();
    await env.mutation.apply(
      [{ kind: "node.update", id: "q", patch: { title: "改名" } }],
      P,
    );
    const v2 = await latest();
    await env.mutation.apply(
      [{ kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } }],
      P,
    );
    await env.mutation.apply([{ kind: "node.delete", id: "q" }], P);

    const title = (state: { nodes: { title: string }[] }) => state.nodes.map((n) => n.title);
    expect(title(await env.versions.stateAt("p1", v1))).toEqual(["问题"]);
    expect(title(await env.versions.stateAt("p1", v2))).toEqual(["改名"]);
    expect(title(await env.versions.stateAt("p1"))).toEqual(["主张"]);
    expect(await titles()).toEqual(["主张"]);
  });

  it("撤销也是历史的一部分", async () => {
    await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "改名" } }], P);
    const changed = await latest();
    await env.mutation.undo("p1");
    const undone = await latest();
    await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "再改" } }], P);
    const at = async (batch: number) => (await env.versions.stateAt("p1", batch)).nodes[0]!.title;
    expect(await at(changed)).toBe("改名");
    expect(await at(undone)).toBe("问题");
  });

  it("包含当时引用的证据，之后的修改不影响", async () => {
    await env.mutation.apply(
      [
        { kind: "evidence.create", value: { id: "ev", ...PAPER, quote: "原文" } },
        { kind: "evidenceLink.create", value: { projectId: "p1", evidenceId: "ev", nodeId: "q" } },
      ],
      P,
    );
    const v = await latest();
    await env.mutation.apply([{ kind: "evidence.update", id: "ev", patch: { quote: "改过" } }], P);
    expect((await env.versions.stateAt("p1", v)).evidence[0]!.quote).toBe("原文");
    expect((await env.versions.stateAt("p1")).evidence[0]!.quote).toBe("改过");
  });

  it("版本号不属于这个项目时报错", async () => {
    await env.mutation.apply([{ kind: "project.create", value: { id: "p2", title: "二" } }], {
      projectId: "p2",
    });
    const other = (await env.mutation.history("p2")).entries[0]!.batchId;
    await expect(env.versions.stateAt("p1", other)).rejects.toMatchObject({
      code: "error-entity-missing",
    });
    await expect(env.versions.restore("p1", 99999, { origin: "human", reason: "" })).rejects.toMatchObject({
      code: "error-entity-missing",
    });
  });
});

describe("差异", () => {
  it("列出新增、删除和逐字段修改，不把时间戳算作修改", async () => {
    const v = await latest();
    await env.mutation.apply(
      [
        { kind: "node.update", id: "q", patch: { title: "改名" } },
        { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } },
      ],
      P,
    );
    const changes = await env.versions.diff("p1", { from: v });
    expect(changes).toMatchObject([
      {
        entity: "node",
        id: "q",
        action: "changed",
        fields: [{ field: "title", before: "问题", after: "改名" }],
      },
      { entity: "node", id: "c", action: "added", title: "主张" },
    ]);
    expect(changes[0]!.fields).toHaveLength(1);
  });

  it("只给 to 时和前一版比较；第一批和空状态比较", async () => {
    const first = (await env.mutation.history("p1")).entries.at(-1)!.batchId;
    expect((await env.versions.diff("p1", { to: first })).map((c) => c.action)).toEqual([
      "added",
      "added",
    ]);
    await env.mutation.apply([{ kind: "node.delete", id: "q" }], P);
    expect(await env.versions.diff("p1", { to: await latest() })).toMatchObject([
      { entity: "node", id: "q", action: "removed" },
    ]);
  });

  it("相同内容没有差异", () => {
    expect(diffVersions(EMPTY_VERSION, EMPTY_VERSION)).toEqual([]);
  });
});

describe("恢复预览", () => {
  it("方向是从当前内容到目标版本：改回旧值，后来新增的会被删除", async () => {
    const v = await latest();
    await env.mutation.apply(
      [
        { kind: "node.update", id: "q", patch: { title: "新问题" } },
        { kind: "node.create", value: { id: "later", projectId: "p1", type: "Method", title: "后来的" } },
      ],
      P,
    );
    expect(await env.versions.restorePreview("p1", v)).toMatchObject([
      {
        id: "q",
        action: "changed",
        fields: [{ field: "title", before: "新问题", after: "问题" }],
      },
      { id: "later", action: "removed", title: "后来的" },
    ]);
  });
});

describe("恢复", () => {
  it("回到旧版本：改回内容、删掉后来的、找回删掉的，关系一起回来", async () => {
    await env.mutation.apply(
      [
        { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } },
        {
          kind: "edge.create",
          value: { id: "e", projectId: "p1", sourceId: "q", targetId: "c", type: "informs" },
        },
      ],
      P,
    );
    const v = await latest();
    await env.mutation.apply([{ kind: "node.delete", id: "c" }], P);
    await env.mutation.apply(
      [
        { kind: "node.update", id: "q", patch: { title: "改名" } },
        { kind: "node.create", value: { id: "later", projectId: "p1", type: "Method", title: "后来的" } },
      ],
      P,
    );

    await env.versions.restore("p1", v, { origin: "human", reason: "回退" });
    expect(await titles()).toEqual(["主张", "问题"]);
    const graph = (await env.repository.getGraph("p1"))!;
    expect(graph.edges.map((edge) => edge.id)).toEqual(["e"]);
    expect(await env.versions.diff("p1", { from: v })).toEqual([]);
  });

  it("恢复本身可以撤销和重做，并记入历史", async () => {
    const v = await latest();
    await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "改名" } }], P);
    await env.versions.restore("p1", v, { origin: "ai", reason: "回退" });
    expect((await env.mutation.history("p1")).entries[0]).toMatchObject({
      origin: "ai",
      reason: "回退",
    });
    expect(await titles()).toEqual(["问题"]);
    await env.mutation.undo("p1");
    expect(await titles()).toEqual(["改名"]);
    await env.mutation.redo("p1");
    expect(await titles()).toEqual(["问题"]);
  });

  it("和当前相同时报错，不产生空记录", async () => {
    const v = await latest();
    const count = (await env.mutation.history("p1")).entries.length;
    await expect(
      env.versions.restore("p1", v, { origin: "human", reason: "" }),
    ).rejects.toMatchObject({ code: "error-version-same" });
    expect((await env.mutation.history("p1")).entries).toHaveLength(count);
  });

  it("不删除别的项目还在用的共享证据", async () => {
    const v = await latest();
    await env.mutation.apply(
      [
        { kind: "evidence.create", value: { id: "ev", ...PAPER, quote: "共享" } },
        { kind: "evidenceLink.create", value: { projectId: "p1", evidenceId: "ev", nodeId: "q" } },
      ],
      P,
    );
    await env.versions.restore("p1", v, { origin: "human", reason: "" });
    expect((await env.store.get("evidence", "ev"))!.deletedAt).toBeNull();
    expect((await env.repository.getGraph("p1"))!.evidenceLinks).toEqual([]);
  });

  it("保存过的版本连布局一起恢复", async () => {
    await env.repository.setLayout("p1", [{ nodeId: "q", x: 10, y: 20 }]);
    const commit = await env.versions.commit("p1", { message: "布局", author: "human" });
    await env.repository.setLayout("p1", [{ nodeId: "q", x: 99, y: 99 }]);
    await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "改名" } }], P);
    await env.versions.restore("p1", commit.batchId, { origin: "human", reason: "" });
    expect(await env.repository.getLayout("p1")).toEqual([{ nodeId: "q", x: 10, y: 20 }]);
  });
});

describe("保存版本", () => {
  it("记录说明、作者和冻结标记，最新的在前", async () => {
    await env.versions.commit("p1", { message: " 第一版 ", author: "human" });
    await env.versions.commit("p1", { message: "方案定稿", frozen: true, author: "ai" });
    expect(await env.versions.listCommits("p1")).toMatchObject([
      { message: "方案定稿", frozen: true, author: "ai" },
      { message: "第一版", frozen: false, author: "human" },
    ]);
  });

  it("说明不能为空", async () => {
    await expect(env.versions.commit("p1", { message: "  ", author: "human" })).rejects.toMatchObject({
      code: "error-commit-message",
    });
  });

  it("保存后通知工作台刷新", async () => {
    const seen: string[] = [];
    env.mutation.onChange((id) => seen.push(id));
    await env.versions.commit("p1", { message: "x", author: "human" });
    expect(seen).toEqual(["p1"]);
  });

  it("导出的历史包含版本和全部操作", async () => {
    await env.versions.commit("p1", { message: "第一版", author: "human" });
    const data = await env.versions.exportHistory("p1");
    expect(data.project.id).toBe("p1");
    expect(data.commits[0]!.message).toBe("第一版");
    expect(data.history.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  });
});

describe("恢复已删除的项目", () => {
  it("删除后出现在已删除列表，恢复后回到项目列表，内容不变", async () => {
    await env.mutation.apply([{ kind: "project.delete", id: "p1" }], P);
    expect((await env.repository.listDeletedProjects()).map((p) => p.id)).toEqual(["p1"]);
    await env.mutation.restoreProject("p1", "human");
    expect(await env.repository.listDeletedProjects()).toEqual([]);
    expect(await titles()).toEqual(["问题"]);
    await env.mutation.undo("p1");
    expect(await env.repository.getGraph("p1")).toBeNull();
  });

  it("没有删除的项目不能恢复", async () => {
    await expect(env.mutation.restoreProject("p1", "human")).rejects.toMatchObject({
      code: "error-entity-missing",
    });
  });
});

describe("CSV", () => {
  const body = (rows: unknown[][]) => toCsv(rows).replace(/^﻿/, "");

  it("开头有 BOM，Excel 才能正确显示中文", () => {
    expect(toCsv([["中文"]]).charCodeAt(0)).toBe(0xfeff);
  });

  it("转义逗号、引号和换行", () => {
    expect(body([['a,b', 'c"d', "e\nf"]])).toBe('"a,b","c""d","e\nf"\r\n');
  });

  it("文献内容不能被表格软件当公式执行", () => {
    expect(body([["=1+1", "+x", "-y", "@z", "正常"]])).toBe("'=1+1,'+x,'-y,'@z,正常\r\n");
  });

  it("空值输出为空", () => {
    expect(body([[null, undefined, 0]])).toBe(",,0\r\n");
  });
});
