import { describe, expect, it } from "vitest";
import { connectionEndpoints, connectionToOperation } from "../../src/domain/connect";
import { childPosition, linearLayout, treeLayout } from "../../src/domain/layout";
import type { GraphNode } from "../../src/domain/model";

const node = (id: string, over: Partial<GraphNode> = {}): GraphNode => ({
  id,
  projectId: "p",
  type: "Idea",
  title: id,
  body: "",
  status: "draft",
  provenance: "human",
  evidenceId: null,
  paperLibrary: null,
  paperItemKey: null,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  ...over,
});

const evidence = node("ev", { type: "EvidenceRecord", evidenceId: "E1" });
const paper = node("pa", { type: "Paper", paperLibrary: "u", paperItemKey: "ITEM" });

describe("connectionEndpoints", () => {
  it("普通节点保留拖动方向", () => {
    const source = node("a");
    const target = node("b");
    expect(connectionEndpoints(source, target)).toEqual({ source, target });
    expect(connectionEndpoints(target, source)).toEqual({ source: target, target: source });
  });

  it.each([evidence, paper])("来源 $title 始终在起点，与写入关联的方向一致", (reference) => {
    const claim = node("claim");
    const expected = { source: reference, target: claim };
    expect(connectionEndpoints(claim, reference)).toEqual(expected);
    expect(connectionEndpoints(reference, claim)).toEqual(expected);
    expect(connectionToOperation(claim, reference, "supports")).toMatchObject({
      value: { nodeId: claim.id },
    });
  });

  it("缺少来源标识的旧节点沿用普通连线方向", () => {
    const claim = node("claim");
    const unbound = node("unbound", { type: "Paper" });
    expect(connectionEndpoints(claim, unbound)).toEqual({ source: claim, target: unbound });
    expect(connectionToOperation(claim, unbound, "supports")).toMatchObject({
      kind: "edge.create", value: { sourceId: claim.id, targetId: unbound.id },
    });
  });
});

describe("connectionToOperation", () => {
  it("普通节点之间是 Edge", () => {
    expect(connectionToOperation(node("a"), node("b"), "supports", "因为")).toEqual({
      kind: "edge.create",
      value: { projectId: "p", sourceId: "a", targetId: "b", type: "supports", rationale: "因为" },
    });
  });

  it("证据到节点是 EvidenceLink，从哪一端拖出都一样", () => {
    const expected = {
      kind: "evidenceLink.create",
      value: { projectId: "p", evidenceId: "E1", nodeId: "a", relation: "supports", rationale: "" },
    };
    expect(connectionToOperation(evidence, node("a"), "supports")).toEqual(expected);
    expect(connectionToOperation(node("a"), evidence, "supports")).toEqual(expected);
  });

  it("文献到节点是 PaperLink", () => {
    expect(connectionToOperation(paper, node("a"), "qualifies")).toEqual({
      kind: "paperLink.create",
      value: {
        projectId: "p",
        nodeId: "a",
        library: "u",
        itemKey: "ITEM",
        relation: "qualifies",
        rationale: "",
      },
    });
  });

  it("拒绝派生关系和无意义的连接", () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as { code: string }).code;
      }
      return null;
    };
    expect(code(() => connectionToOperation(evidence, paper, "cites"))).toBe(
      "error-evidence-paper-derived",
    );
    expect(code(() => connectionToOperation(node("a"), node("a"), "supports"))).toBe(
      "error-self-loop",
    );
    expect(code(() => connectionToOperation(node("a"), node("b"), "cites"))).toBe(
      "error-cites-derived",
    );
    expect(
      code(() => connectionToOperation(node("a"), node("b", { projectId: "q" }), "supports")),
    ).toBe("error-cross-project");
    expect(
      code(() =>
        connectionToOperation(evidence, node("e2", { type: "EvidenceRecord", evidenceId: "E2" }), "supports"),
      ),
    ).toBe("error-source-to-source");
  });
});

describe("treeLayout", () => {
  const by = (positions: ReturnType<typeof treeLayout>) =>
    Object.fromEntries(positions.map((p) => [p.nodeId, p]));

  it("父节点在子节点上方并居中，同层不重叠", () => {
    const p = by(
      treeLayout(["r", "a", "b"], [
        { source: "r", target: "a" },
        { source: "r", target: "b" },
      ]),
    );
    expect(p.r!.y).toBeLessThan(p.a!.y);
    expect(p.a!.y).toBe(p.b!.y);
    expect(p.a!.x).not.toBe(p.b!.x);
    expect(p.r!.x).toBe((p.a!.x + p.b!.x) / 2);
  });

  it("有环和孤立节点时每个节点都有位置", () => {
    const positions = treeLayout(["a", "b", "c"], [
      { source: "a", target: "b" },
      { source: "b", target: "a" },
    ]);
    expect(positions.map((p) => p.nodeId).sort()).toEqual(["a", "b", "c"]);
  });

  it("忽略指向未知节点的连线", () => {
    expect(treeLayout(["a"], [{ source: "a", target: "gone" }])).toHaveLength(1);
  });

  const layerOf = (positions: ReturnType<typeof treeLayout>) =>
    Object.fromEntries(positions.map((p) => [p.nodeId, p.y]));

  it("有包含关系时，层级只由包含决定，旨在回答等关系不会把问题推到深层", () => {
    // 总问题包含 RQ 和研究设计，研究设计包含方法，方法旨在回答 RQ。
    const y = layerOf(
      treeLayout(["root", "rq", "design", "method"], [
        { source: "root", target: "rq", relation: "contains" },
        { source: "root", target: "design", relation: "contains" },
        { source: "design", target: "method", relation: "contains" },
        { source: "method", target: "rq", relation: "addresses" },
      ]),
    );
    expect(y.rq).toBe(y.design);
    expect(y.root).toBeLessThan(y.rq!);
    expect(y.method).toBeGreaterThan(y.design!);
  });

  it("不在包含关系里的节点挂在它所连节点的下一层，而不是挤到第一层", () => {
    const y = layerOf(
      treeLayout(["root", "judge", "task", "pilot"], [
        { source: "root", target: "judge", relation: "contains" },
        { source: "judge", target: "task", relation: "depends_on" },
        { source: "pilot", target: "task", relation: "informs" },
      ]),
    );
    expect(y.task).toBeGreaterThan(y.judge!);
    expect(y.pilot).toBeGreaterThan(y.task!);
    expect(y.pilot).not.toBe(y.root);
  });

  it("没有包含关系时，只往外连的节点放在所连节点的上一层", () => {
    const y = layerOf(
      treeLayout(["a", "b", "c", "lone"], [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
        { source: "lone", target: "c" },
      ]),
    );
    expect(y.lone).toBe(y.b);
  });

  it("同一层的节点之间留出间距，不重叠", () => {
    const ids = ["r", ...Array.from({ length: 8 }, (_, i) => `c${i}`)];
    const links = ids.slice(1).map((target) => ({ source: "r", target, relation: "contains" }));
    for (const [direction, size] of [
      ["vertical", 190],
      ["horizontal", 90],
    ] as const) {
      const placed = treeLayout(ids, links, direction).filter((p) => p.nodeId !== "r");
      const cross = placed
        .map((p) => (direction === "vertical" ? p.x : p.y))
        .sort((a, b) => a - b);
      for (let i = 1; i < cross.length; i++) {
        expect(cross[i]! - cross[i - 1]!).toBeGreaterThanOrEqual(size);
      }
    }
  });

  it("互不相连的几组分开摆放，不会叠在一起", () => {
    const placed = treeLayout(["a", "b", "c", "d"], [
      { source: "a", target: "b" },
      { source: "c", target: "d" },
    ]);
    const p = Object.fromEntries(placed.map((q) => [q.nodeId, q]));
    expect(Math.abs(p.a!.x - p.c!.x)).toBeGreaterThanOrEqual(190);
  });

  it("跨层的连线不会和中间层的节点重叠", () => {
    // a 包含 b、c，b 包含 d；a 另有一条线直接连到 d 所在层的 e。
    const placed = treeLayout(["a", "b", "c", "d", "e"], [
      { source: "a", target: "b", relation: "contains" },
      { source: "a", target: "c", relation: "contains" },
      { source: "b", target: "d", relation: "contains" },
      { source: "c", target: "e", relation: "contains" },
      { source: "a", target: "e", relation: "informs" },
    ]);
    expect(new Set(placed.map((p) => `${p.x},${p.y}`)).size).toBe(5);
  });
});

describe("linearLayout", () => {
  it("研究主线从左到右，理由和证据分布在主线两侧", () => {
    const nodes = [
      { id: "q", type: "Question" },
      { id: "i", type: "Idea" },
      { id: "i2", type: "Idea" },
      { id: "m", type: "Method" },
      { id: "w", type: "Warrant" },
      { id: "concept", type: "Concept" },
      { id: "e", type: "EvidenceRecord" },
      { id: "paper", type: "Paper" },
    ];
    const links = [
      { source: "i", target: "q", relation: "addresses" },
      { source: "i2", target: "q", relation: "addresses" },
      { source: "m", target: "i", relation: "derived_from" },
      { source: "w", target: "i", relation: "supports" },
      { source: "concept", target: "q", relation: "informs" },
      { source: "e", target: "w", relation: "supports" },
      { source: "e", target: "paper", relation: "cites" },
    ];
    const placed = linearLayout(nodes, links);
    const at = Object.fromEntries(placed.map((position) => [position.nodeId, position]));

    expect(at.q!.x).toBeLessThan(at.i!.x);
    expect(at.i!.x).toBeLessThan(at.m!.x);
    expect(at.i2!.x).toBe(at.i!.x);
    expect(at.i2!.y).not.toBe(at.i!.y);

    expect(at.w!.y).toBeLessThan(at.i!.y);
    expect(at.concept!.y).toBeLessThan(at.q!.y);
    // 证据支持依据，跟依据同在主线上方，连线才不用穿过主线；文献跟着证据。
    expect(at.e!.y).toBeLessThan(at.i!.y);
    expect(at.paper!.y).toBeLessThan(at.i!.y);
    expect(at.paper!.x).toBeLessThan(at.e!.x);
    expect(at.e!.x).toBeLessThan(at.w!.x);
    expect(at.w!.x).toBeLessThan(at.i!.x);
    expect(new Set(placed.map((position) => `${position.x},${position.y}`)).size).toBe(
      nodes.length,
    );
  });

  it("并列研究问题各自成轨，按问题、方法、结论从左到右排列", () => {
    const nodes = [
      { id: "root", type: "Question" },
      { id: "q1", type: "Question" },
      { id: "q2", type: "Question" },
      { id: "q3", type: "Question" },
      { id: "q4", type: "Question" },
      { id: "m1", type: "Method" },
      { id: "m2", type: "Method" },
      { id: "m3", type: "Method" },
      { id: "m4", type: "Method" },
      { id: "c1", type: "Idea" },
      { id: "c2", type: "Idea" },
      { id: "c3", type: "Idea" },
      { id: "c4", type: "Idea" },
      { id: "synthesis", type: "Idea" },
      { id: "limit1", type: "Idea" },
      { id: "bg1", type: "Warrant" },
      { id: "evidence1", type: "EvidenceRecord" },
      { id: "concept", type: "Concept" },
    ];
    const links = [
      ...["q1", "q2", "q3", "q4"].map((q) => ({
        source: "root",
        target: q,
        relation: "contains",
      })),
      ...["1", "2", "3", "4"].flatMap((index) => [
        { source: `m${index}`, target: `q${index}`, relation: "addresses" },
        { source: `c${index}`, target: `m${index}`, relation: "derived_from" },
        { source: `c${index}`, target: "synthesis", relation: "supports" },
      ]),
      { source: "synthesis", target: "root", relation: "addresses" },
      { source: "limit1", target: "c1", relation: "qualifies" },
      { source: "bg1", target: "c1", relation: "supports" },
      { source: "evidence1", target: "c1", relation: "supports" },
      { source: "concept", target: "synthesis", relation: "informs" },
    ];
    const at = Object.fromEntries(
      linearLayout(nodes, links).map((position) => [position.nodeId, position]),
    );
    const questions = ["q1", "q2", "q3", "q4"].map((id) => at[id]!);

    expect(new Set(questions.map((position) => position.x)).size).toBe(1);
    expect(new Set(questions.map((position) => position.y)).size).toBe(4);
    for (const index of ["1", "2", "3", "4"]) {
      expect(at[`q${index}`]!.x).toBeLessThan(at[`m${index}`]!.x);
      expect(at[`m${index}`]!.x).toBeLessThan(at[`c${index}`]!.x);
      expect(at[`c${index}`]!.x).toBeLessThan(at.synthesis!.x);
    }
    expect(at.root!.x).toBeLessThan(at.q1!.x);
    expect(at.limit1!.x).toBeGreaterThan(at.c1!.x);
    expect(at.evidence1!.y).toBeGreaterThan(at.c1!.y);
    expect(at.evidence1!.y).toBeLessThan(at.q2!.y);
    expect(Math.abs(at.evidence1!.x - at.c1!.x)).toBeLessThanOrEqual(330);
    expect(at.bg1!.y).toBeLessThan(at.c1!.y);
    expect(at.concept!.y).not.toBe(at.synthesis!.y);
  });

  it("树杈识别不依赖 Question 类型，主次板块仍会分开排列", () => {
    const nodes = [
      { id: "hub", type: "Idea" },
      { id: "method", type: "Method" },
      { id: "claim", type: "Idea" },
      { id: "action", type: "Method" },
    ];
    const links = [
      { source: "hub", target: "method", relation: "contains" },
      { source: "hub", target: "claim", relation: "contains" },
      { source: "hub", target: "action", relation: "contains" },
    ];
    const at = Object.fromEntries(
      linearLayout(nodes, links).map((position) => [position.nodeId, position]),
    );
    expect(at.hub!.x).toBeLessThan(at.method!.x);
    expect(at.method!.x).toBe(at.claim!.x);
    expect(at.method!.x).toBe(at.action!.x);
    expect(new Set([at.method!.y, at.claim!.y, at.action!.y]).size).toBe(3);
  });
});

describe("childPosition", () => {
  it("放在父节点下方，已被占用时向右让开", () => {
    expect(childPosition({ x: 0, y: 0 }, [])).toEqual({ x: 0, y: 110 });
    expect(childPosition({ x: 0, y: 0 }, [{ x: 0, y: 110 }])).toEqual({ x: 240, y: 110 });
  });
});
