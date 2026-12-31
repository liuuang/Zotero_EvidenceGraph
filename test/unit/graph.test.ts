import { beforeEach, describe, expect, it } from "vitest";
import { canvasEdges, descendants, papersForNode } from "../../src/domain/graph";
import { rebindPaperOps } from "../../src/domain/repair";
import type { ProjectGraph } from "../../src/services/GraphRepository";
import { createEnv, seedProject, type Env } from "./_helpers";

const P = { projectId: "p1" };

describe("派生数据", () => {
  let env: Env;
  let graph: ProjectGraph;

  beforeEach(async () => {
    env = await createEnv();
    await seedProject(env);
    await env.mutation.apply(
      [
        { kind: "evidence.create", value: { id: "ev", library: "g:7", itemKey: "EVPAPER1", quote: "原文", annotationKey: "ANNO" } },
        { kind: "node.create", value: { id: "topic", projectId: "p1", type: "Concept", title: "主题" } },
        { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } },
        { kind: "node.create", value: { id: "en", projectId: "p1", type: "EvidenceRecord", title: "证据", evidenceId: "ev" } },
        { kind: "node.create", value: { id: "pn", projectId: "p1", type: "Paper", title: "文献", paperLibrary: "u", paperItemKey: "PAPER001" } },
        { kind: "node.create", value: { id: "epn", projectId: "p1", type: "Paper", title: "证据文献", paperLibrary: "g:7", paperItemKey: "EVPAPER1" } },
        { kind: "edge.create", value: { id: "e1", projectId: "p1", sourceId: "q", targetId: "topic", type: "contains" } },
        { kind: "edge.create", value: { id: "e2", projectId: "p1", sourceId: "topic", targetId: "c", type: "contains" } },
        { kind: "edge.create", value: { id: "e3", projectId: "p1", sourceId: "c", targetId: "q", type: "informs" } },
        { kind: "paperLink.create", value: { id: "l1", projectId: "p1", nodeId: "topic", library: "u", itemKey: "PAPER001", relation: "qualifies" } },
        { kind: "paperLink.create", value: { id: "l2", projectId: "p1", nodeId: "topic", library: "u", itemKey: "PAPER002" } },
        { kind: "evidenceLink.create", value: { id: "el", projectId: "p1", evidenceId: "ev", nodeId: "c", relation: "supports" } },
      ],
      P,
    );
    graph = (await env.repository.getGraph("p1"))!;
  });

  it("descendants 只沿 contains 向下，有环也能结束", () => {
    expect([...descendants(graph, "topic")].sort()).toEqual(["c", "topic"]);
    expect([...descendants(graph, "q")].sort()).toEqual(["c", "q", "topic"]);
  });

  it("批量定位聚合四条路径的文献且不重复，跨库的也在内", () => {
    const keys = papersForNode(graph, "topic").map((p) => `${p.library}/${p.itemKey}`).sort();
    expect(keys).toEqual(["g:7/EVPAPER1", "u/PAPER001", "u/PAPER002"]);
    expect(papersForNode(graph, "pn")).toEqual([{ library: "u", itemKey: "PAPER001" }]);
    expect(papersForNode(graph, "en")).toEqual([{ library: "g:7", itemKey: "EVPAPER1" }]);
  });

  it("连线从关联派生，只在节点存在时画出", () => {
    const edges = canvasEdges(graph);
    const find = (id: string) => edges.find((e) => e.id === id);
    expect(find("edge:e1")).toMatchObject({ source: "q", target: "topic", relation: "contains" });
    expect(find("paperLink:l1")).toMatchObject({ source: "pn", target: "topic", relation: "qualifies" });
    // PAPER002 没有节点，所以没有连线，但关联依然存在。
    expect(find("paperLink:l2")).toBeUndefined();
    expect(find("evidenceLink:el")).toMatchObject({ source: "en", target: "c", relation: "supports" });
    expect(find("evidencePaper:ev")).toMatchObject({ source: "en", target: "epn", relation: "cites", entityId: null });
  });

  it("撤销后派生连线一起消失", async () => {
    await env.mutation.apply([{ kind: "evidenceLink.delete", id: "el" }], P);
    const next = (await env.repository.getGraph("p1"))!;
    expect(canvasEdges(next).find((e) => e.id === "evidenceLink:el")).toBeUndefined();
  });

  describe("改绑", () => {
    const apply = async (ops: ReturnType<typeof rebindPaperOps>) => {
      await env.mutation.apply(ops, P);
      return (await env.repository.getGraph("p1"))!;
    };

    it("合并：改绑文献但保留标注，附件 key 清空", async () => {
      const next = await apply(
        rebindPaperOps(graph, { library: "g:7", itemKey: "EVPAPER1" }, { library: "g:7", itemKey: "NEWPAPER" }, { keepAnnotation: true }),
      );
      expect(next.evidence[0]).toMatchObject({ itemKey: "NEWPAPER", annotationKey: "ANNO", attachmentKey: null });
      expect(next.nodes.find((n) => n.id === "epn")).toMatchObject({ paperItemKey: "NEWPAPER" });
    });

    it("改绑到另一篇：标注和页码作废", async () => {
      const next = await apply(
        rebindPaperOps(graph, { library: "g:7", itemKey: "EVPAPER1" }, { library: "u", itemKey: "OTHER" }, { keepAnnotation: false }),
      );
      expect(next.evidence[0]).toMatchObject({ library: "u", itemKey: "OTHER", annotationKey: null, pageIndex: null });
    });

    it("目标已关联同一节点时合并关联，不违反唯一约束", async () => {
      const next = await apply(
        rebindPaperOps(graph, { library: "u", itemKey: "PAPER001" }, { library: "u", itemKey: "PAPER002" }, { keepAnnotation: false }),
      );
      expect(next.paperLinks.map((l) => l.itemKey)).toEqual(["PAPER002"]);
    });

    it("改绑到自身不产生操作；可以撤销", async () => {
      const paper = { library: "u", itemKey: "PAPER001" } as const;
      expect(rebindPaperOps(graph, paper, paper, { keepAnnotation: true })).toEqual([]);
      await apply(rebindPaperOps(graph, paper, { library: "u", itemKey: "X" }, { keepAnnotation: false }));
      await env.mutation.undo("p1");
      expect((await env.repository.getGraph("p1"))!.paperLinks.map((l) => l.itemKey)).toContain("PAPER001");
    });
  });
});
