import { describe, expect, it } from "vitest";
import { inheritedSources } from "../../src/domain/graph";

const edge = (sourceId: string, targetId: string, type = "supports") => ({ id: `${sourceId}-${targetId}`, sourceId, targetId, type });
const node = (id: string, extra = {}) => ({ id, ...extra });
const evidence = (id: string, itemKey = "P1") => ({ id, library: "u", itemKey });
const graph = (g: object) => ({ nodes: [], edges: [], paperLinks: [], evidence: [], evidenceLinks: [], ...g }) as never;

describe("文献和证据沿连线传递", () => {
  const chain = graph({
    nodes: [node("w"), node("c"), node("d")],
    edges: [edge("w", "c"), edge("c", "d")],
    evidence: [evidence("e1")],
    evidenceLinks: [{ evidenceId: "e1", nodeId: "w" }],
    paperLinks: [{ library: "u", itemKey: "P2", nodeId: "c" }],
  });

  it("下游节点能看到上游的证据和文献，并记录经过谁、隔几步", () => {
    const { papers, evidence: list } = inheritedSources(chain, "d");
    expect(list.map(x => [x.evidence.id, x.via, x.depth])).toEqual([["e1", "w", 2]]);
    expect(papers.map(x => [x.paper.itemKey, x.via, x.depth])).toEqual([["P2", "c", 1], ["P1", "w", 2]]);
  });

  it("上游节点看不到下游的来源", () => {
    expect(inheritedSources(chain, "w")).toEqual({ papers: [], evidence: [] });
  });

  it("自己直接关联的不重复列出", () => {
    const g = graph({
      nodes: [node("a"), node("b")],
      edges: [edge("a", "b")],
      evidence: [evidence("e1")],
      evidenceLinks: [{ evidenceId: "e1", nodeId: "a" }, { evidenceId: "e1", nodeId: "b" }],
    });
    expect(inheritedSources(g, "b")).toEqual({ papers: [], evidence: [] });
  });

  it("包含关系不传递，成环也能结束", () => {
    const g = graph({
      nodes: [node("p"), node("x"), node("y")],
      edges: [edge("p", "x", "contains"), edge("x", "y"), edge("y", "x")],
      paperLinks: [{ library: "u", itemKey: "P1", nodeId: "p" }],
    });
    expect(inheritedSources(g, "x").papers).toEqual([]);
  });

  it("记录倒序地址，并按路径算出支持还是反驳", () => {
    const g = graph({
      nodes: [node("a"), node("b"), node("c")],
      edges: [edge("a", "b", "contradicts"), edge("b", "c")],
      evidence: [evidence("e1"), evidence("e2", "P2")],
      evidenceLinks: [
        { evidenceId: "e1", nodeId: "a", relation: "supports" },
        { evidenceId: "e2", nodeId: "a", relation: "contradicts" },
      ],
    });
    const list = inheritedSources(g, "c").evidence;
    expect(list.map(x => [x.evidence.id, x.stance, x.path])).toEqual([
      ["e1", -1, ["b", "a"]],
      ["e2", 1, ["b", "a"]],
    ]);
  });

  it("限定和依赖算条件：依赖顺着箭头走，路径上有条件整条就是条件", () => {
    const g = graph({
      nodes: [node("cond"), node("base"), node("claim"), node("x")],
      edges: [edge("cond", "claim", "qualifies"), edge("claim", "base", "depends_on"), edge("x", "cond")],
      evidence: [evidence("e1"), evidence("e2", "P2"), evidence("e3", "P3")],
      evidenceLinks: [
        { evidenceId: "e1", nodeId: "cond" },
        { evidenceId: "e2", nodeId: "base" },
        { evidenceId: "e3", nodeId: "x" },
      ],
    });
    const list = inheritedSources(g, "claim").evidence;
    expect(list.map(item => [item.evidence.id, item.stance]).sort()).toEqual([["e1", 0], ["e2", 0], ["e3", 0]]);
    // 依赖的方向不能传反：base 看不到 claim 这边的来源。
    expect(inheritedSources(g, "base").evidence).toEqual([]);
  });

  it("来源于和提供参考不传递", () => {
    const g = graph({
      nodes: [node("a"), node("b"), node("c")],
      edges: [edge("a", "c", "derived_from"), edge("c", "a", "derived_from"), edge("b", "c", "informs")],
      paperLinks: [{ library: "u", itemKey: "P1", nodeId: "a" }, { library: "u", itemKey: "P2", nodeId: "b" }],
    });
    expect(inheritedSources(g, "c").papers).toEqual([]);
  });

  it("只有支持和反驳传递，其他关系不算", () => {
    const g = graph({
      nodes: [node("a"), node("b")],
      edges: [edge("a", "b", "informs")],
      paperLinks: [{ library: "u", itemKey: "P1", nodeId: "a" }],
    });
    expect(inheritedSources(g, "b").papers).toEqual([]);
  });

  it("上游本身是证据节点或文献节点时也算", () => {
    const g = graph({
      nodes: [node("en", { evidenceId: "e1" }), node("pn", { paperLibrary: "u", paperItemKey: "P9" }), node("c")],
      edges: [edge("en", "c"), edge("pn", "c")],
      evidence: [evidence("e1")],
    });
    const result = inheritedSources(g, "c");
    expect(result.evidence.map(x => x.evidence.id)).toEqual(["e1"]);
    expect(result.papers.map(x => x.paper.itemKey).sort()).toEqual(["P1", "P9"]);
  });
});
