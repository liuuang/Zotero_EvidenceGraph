import { describe, it, expect } from "vitest";
import { createEnv } from "./_helpers";
import { reparentOps } from "../../src/domain/hierarchy";

async function fixture() {
  const env = await createEnv();
  await env.mutation.apply(
    [
      { kind: "project.create", value: { id: "p", title: "test" } },
      ...["a", "b", "c", "d"].map((id) => ({
        kind: "node.create" as const,
        value: { id, projectId: "p", type: "Idea" as const, title: id },
      })),
      {
        kind: "edge.create",
        value: {
          id: "ab",
          projectId: "p",
          sourceId: "a",
          targetId: "b",
          type: "contains",
        },
      },
      {
        kind: "edge.create",
        value: {
          id: "bc",
          projectId: "p",
          sourceId: "b",
          targetId: "c",
          type: "contains",
        },
      },
      {
        kind: "edge.create",
        value: {
          id: "db",
          projectId: "p",
          sourceId: "d",
          targetId: "b",
          type: "supports",
        },
      },
    ],
    { projectId: "p" },
  );
  return env;
}
describe("目录拖动层级", () => {
  it("改变父级保留其他关系，撤销恢复原父级", async () => {
    const env = await fixture();
    const graph = (await env.repository.getGraph("p"))!;
    await env.mutation.apply(reparentOps(graph.nodes, graph.edges, "b", "d"), {
      projectId: "p",
    });
    let next = (await env.repository.getGraph("p"))!;
    expect(
      next.edges.find((e) => e.targetId === "b" && e.type === "contains")?.sourceId,
    ).toBe("d");
    expect(next.edges.find((e) => e.id === "db")?.type).toBe("supports");
    expect(next.edges.find((e) => e.id === "bc")).toBeTruthy();
    await env.mutation.undo("p");
    next = (await env.repository.getGraph("p"))!;
    expect(next.edges.find((e) => e.id === "ab")).toBeTruthy();
  });
  it("移为顶层只删除原 contains，重复拖入同一父级不写历史", async () => {
    const env = await fixture();
    const graph = (await env.repository.getGraph("p"))!;
    expect(reparentOps(graph.nodes, graph.edges, "b", "a")).toEqual([]);
    expect(reparentOps(graph.nodes, graph.edges, "b", null)).toEqual([
      { kind: "edge.delete", id: "ab" },
    ]);
  });
  it("拒绝自身、后代、缺失节点和来源节点", async () => {
    const env = await fixture();
    const graph = (await env.repository.getGraph("p"))!;
    expect(() => reparentOps(graph.nodes, graph.edges, "a", "a")).toThrow();
    expect(() => reparentOps(graph.nodes, graph.edges, "a", "c")).toThrow();
    expect(() => reparentOps(graph.nodes, graph.edges, "missing", "a")).toThrow();
    const paper = { ...graph.nodes[0]!, id: "paper", type: "Paper" as const };
    expect(() =>
      reparentOps([...graph.nodes, paper], graph.edges, "a", "paper"),
    ).toThrow();
  });
});
