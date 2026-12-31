import { describe, expect, it } from "vitest";
import { createEnv, seedProject } from "./_helpers";

async function setup() {
  const env = await createEnv();
  await seedProject(env);
  await env.mutation.apply(
    [
      { kind: "evidence.create", value: { id: "ev", library: "u", itemKey: "ITEM0001", quote: "原文" } },
      { kind: "evidence.create", value: { id: "own", library: "u", itemKey: "ITEM0002", quote: "只在 p1" } },
      { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } },
      { kind: "evidenceLink.create", value: { id: "l1", projectId: "p1", evidenceId: "ev", nodeId: "c" } },
      { kind: "evidenceLink.create", value: { id: "l2", projectId: "p1", evidenceId: "own", nodeId: "c" } },
    ],
    { projectId: "p1" },
  );
  await env.repository.setLayout("p1", [{ nodeId: "c", x: 1, y: 2 }]);
  // 另一个项目也引用 ev。
  await env.mutation.apply(
    [
      { kind: "project.create", value: { id: "p2", title: "别的项目" } },
      { kind: "node.create", value: { id: "c2", projectId: "p2", type: "Idea", title: "别的主张" } },
      { kind: "evidenceLink.create", value: { id: "l3", projectId: "p2", evidenceId: "ev", nodeId: "c2" } },
    ],
    { projectId: "p2" },
  );
  return env;
}

const count = async (env: Awaited<ReturnType<typeof createEnv>>, table: string, where = "1 = 1", params: string[] = []) =>
  (await env.store.sql.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, ["n"], params))[0]!.n;

describe("彻底删除项目", () => {
  it("还没删除的项目不能彻底删除", async () => {
    const env = await setup();
    await expect(env.repository.purgeProject("p1")).rejects.toThrow();
    expect(await env.repository.getGraph("p1")).not.toBeNull();
  });

  it("删除后彻底删除：项目的数据和历史都没了，别的项目还在用的证据留下", async () => {
    const env = await setup();
    await env.mutation.apply([{ kind: "project.delete", id: "p1" }], { projectId: "p1" });
    const result = await env.repository.purgeProject("p1");
    expect(result).toEqual({ evidence: 1 });

    for (const table of ["node", "edge", "evidence_link", "paper_link", "layout", "op_batch", "version_commit"]) {
      expect(await count(env, table, "project_id = ?", ["p1"]), table).toBe(0);
    }
    expect(await count(env, "project", "id = ?", ["p1"])).toBe(0);
    expect(await count(env, "evidence", "id = ?", ["own"])).toBe(0);
    expect(await count(env, "evidence", "id = ?", ["ev"])).toBe(1);
    expect((await env.repository.listDeletedProjects()).map((p) => p.id)).not.toContain("p1");
    // 别的项目不受影响，还能正常读和撤销。
    expect((await env.repository.getGraph("p2"))!.evidenceLinks).toHaveLength(1);
    await env.mutation.undo("p2");
  });

  it("最后一个用到证据的项目也彻底删除后，证据一起删掉", async () => {
    const env = await setup();
    await env.mutation.apply([{ kind: "project.delete", id: "p1" }], { projectId: "p1" });
    await env.repository.purgeProject("p1");
    await env.mutation.apply([{ kind: "project.delete", id: "p2" }], { projectId: "p2" });
    expect(await env.repository.purgeProject("p2")).toEqual({ evidence: 1 });
    expect(await count(env, "evidence")).toBe(0);
  });
});
