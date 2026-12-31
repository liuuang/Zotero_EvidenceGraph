import { describe, expect, it } from "vitest";
import { anchorForConnection, connectionToOperation } from "../../src/domain/connect";
import { bezierControls, isSide, routeEdges, sampleRoutePath, pointAlongPolyline, type EdgeRoute, type NodeBox } from "../../src/domain/edgeRouting";
import { sanitizeSettings } from "../../src/domain/settings";
import type { GraphNode } from "../../src/domain/model";
import { compactLayout, treeLayout } from "../../src/domain/layout";

function expectLabelOnRoute(route: EdgeRoute): void {
  const points = sampleRoutePath(route);
  // 主干是直线段，中间没有采样点，所以按线段距离判断。
  const distance = Math.min(...points.slice(1).map((b, i) => {
    const a = points[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((route.labelX! - a.x) * dx + (route.labelY! - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(route.labelX! - a.x - dx * t, route.labelY! - a.y - dy * t);
  }));
  expect(distance).toBeLessThan(0.001);
  expect(route.labelRatio).toBeGreaterThan(0);
  expect(route.labelRatio).toBeLessThan(1);
}

const box = (x: number, y: number): NodeBox => ({ x, y, width: 190, height: 70 });
const boxes = (entries: Record<string, NodeBox>) => new Map(Object.entries(entries));
const edge = (id: string, source: string, target: string, relation = "informs") => ({
  id,
  source,
  target,
  relation,
});

describe("routeEdges 选择连接的面", () => {
  it("左右排列时走左右两面", () => {
    const { edges } = routeEdges([edge("e", "a", "b")], boxes({ a: box(0, 0), b: box(400, 0) }));
    expect(edges.get("e")).toMatchObject({ sourceSide: "right", targetSide: "left" });
  });

  it("上下排列时走上下两面", () => {
    const { edges } = routeEdges([edge("e", "a", "b")], boxes({ a: box(0, 300), b: box(0, 0) }));
    expect(edges.get("e")).toMatchObject({ sourceSide: "top", targetSide: "bottom" });
  });

  it("目标在左边时反过来", () => {
    const { edges } = routeEdges([edge("e", "a", "b")], boxes({ a: box(500, 0), b: box(0, 0) }));
    expect(edges.get("e")).toMatchObject({ sourceSide: "left", targetSide: "right" });
  });

  it("起止点落在节点边框上", () => {
    const { edges } = routeEdges([edge("e", "a", "b")], boxes({ a: box(0, 0), b: box(400, 100) }));
    const route = edges.get("e")!;
    expect(route.sourceX).toBe(190);
    expect(route.sourceY).toBe(35);
    expect(route.targetX).toBe(400);
    expect(route.targetY).toBe(135);
  });
});

describe("routeEdges 同一面按关系均分", () => {
  const fan = boxes({
    a: box(0, 0),
    b: box(400, -200),
    c: box(400, 0),
    d: box(400, 200),
  });

  it("每种关系一段，按对端位置排序以减少交叉", () => {
    const { sides } = routeEdges(
      [edge("1", "a", "d", "contradicts"), edge("2", "a", "b", "supports"), edge("3", "a", "c", "informs")],
      fan,
    );
    expect(sides.get("a")!.right).toEqual(["supports", "informs", "contradicts"]);
  });

  it("不同关系的线落在各自那一段，互不重合", () => {
    const { edges } = routeEdges(
      [edge("2", "a", "b", "supports"), edge("3", "a", "c", "informs"), edge("1", "a", "d", "contradicts")],
      fan,
    );
    // 高度 70，两端各让出 10（圆角和类型色条），中间 50 均分三段，各取中点。
    expect(edges.get("2")!.sourceY).toBeCloseTo(10 + 50 / 6);
    expect(edges.get("3")!.sourceY).toBeCloseTo(35);
    expect(edges.get("1")!.sourceY).toBeCloseTo(10 + (50 * 5) / 6);
  });

  it("同一种关系只占一段，段内的线也分开", () => {
    const { edges, sides } = routeEdges(
      [edge("2", "a", "b", "supports"), edge("3", "a", "c", "supports")],
      fan,
    );
    expect(sides.get("a")!.right).toEqual(["supports"]);
    expect(edges.get("2")!.sourceY).toBeCloseTo(10 + 12.5);
    expect(edges.get("3")!.sourceY).toBeCloseTo(10 + 37.5);
  });

  it("没有连线的面不显示颜色段", () => {
    const { sides } = routeEdges([edge("e", "a", "c")], fan);
    expect(Object.keys(sides.get("a")!)).toEqual(["right"]);
    expect(sides.has("b")).toBe(false);
  });

  it("结果不受连线输入顺序影响", () => {
    const list = [edge("1", "a", "d", "contradicts"), edge("2", "a", "b", "supports"), edge("3", "a", "c", "supports")];
    const forward = routeEdges(list, fan);
    const backward = routeEdges([...list].reverse(), fan);
    expect(backward.sides.get("a")).toEqual(forward.sides.get("a"));
    for (const { id } of list) expect(backward.edges.get(id)).toEqual(forward.edges.get(id));
  });

  it("忽略指向未知节点和指向自己的连线", () => {
    const { edges } = routeEdges([edge("gone", "a", "x"), edge("self", "a", "a")], fan);
    expect(edges.size).toBe(0);
  });
});

describe("同一种关系先合并再分叉", () => {
  // 上下排版：a 在上，b、c、d 在下面一层。
  const tree = boxes({ a: box(300, 0), b: box(0, 300), c: box(300, 300), d: box(600, 300) });
  const fan = [edge("ab", "a", "b", "supports"), edge("ac", "a", "c", "supports"), edge("extra", "a", "d", "supports"), edge("ad", "a", "d", "informs")];

  it("关掉时每条线单独走、单独标", () => {
    const { edges } = routeEdges(fan, tree);
    expect(edges.get("ab")!.sourceX).not.toBe(edges.get("ac")!.sourceX);
    for (const id of ["ab", "ac", "ad"]) {
      expect(edges.get(id)).toMatchObject({ label: "own" });
      expect(edges.get(id)!.sourceJunction).toBeUndefined();
    }
  });

  it("打开时同一种关系共用连接点和主干，关系名只标一次并靠近整束中央", () => {
    const { edges } = routeEdges(fan, tree, { bundle: true });
    const ab = edges.get("ab")!;
    const ac = edges.get("ac")!;
    expect([ab.sourceX, ab.sourceY]).toEqual([ac.sourceX, ac.sourceY]);
    expect(ab.sourceJunction).toEqual(ac.sourceJunction);
    // 主干从底面直着向下。
    expect(ab.sourceJunction!.x).toBe(ab.sourceX);
    expect(ab.sourceJunction!.y).toBeGreaterThan(ab.sourceY);
    expect([ab.label, ac.label].sort()).toEqual(["none", "trunk"]);
    // 标签落在整组共用的主干上，而不是某一条分支的中段。
    const labelled = ab.label === "trunk" ? ab : ac;
    expectLabelOnRoute(labelled);
    expect(labelled.labelX).toBeCloseTo(labelled.sourceX);
    expect(labelled.labelY).toBeGreaterThan(labelled.sourceY);
    expect(labelled.labelY).toBeLessThanOrEqual(labelled.sourceJunction!.y);
    // 只有一条的关系不合并，照常标在自己线上。
    expect(edges.get("ad")).toMatchObject({ label: "own" });
    expect(edges.get("ad")!.sourceJunction).toBeUndefined();
  });

  it("主干长度随距离变化，但有上下限", () => {
    // b、c 和 a 横向有重叠，一定走上下面。
    const near = routeEdges(fan.slice(0, 3), boxes({ a: box(300, 0), b: box(200, 90), c: box(400, 90), d: box(600,90) }), { bundle: true });
    const far = routeEdges(fan.slice(0, 3), boxes({ a: box(300, 0), b: box(200, 2000), c: box(400, 2000), d: box(600,2000) }), { bundle: true });
    const trunk = (r: ReturnType<typeof routeEdges>) => r.edges.get("ab")!.sourceJunction!.y - r.edges.get("ab")!.sourceY;
    expect(trunk(near)).toBeCloseTo(20 * 0.6);
    expect(trunk(far)).toBe(100);
  });

  it("左右主干按空隙和标签宽度分叉", () => {
    const side = boxes({ a: box(0, 300), b: box(800, 0), c: box(800, 300), d: box(800, 600) });
    const { edges } = routeEdges(fan.slice(0, 2).concat(edge("ad2", "a", "d", "supports")), side, { bundle: true });
    const ab = edges.get("ab")!;
    expect(ab.sourceSide).toBe("right");
    expect(ab.sourceJunction!.x - ab.sourceX).toBeLessThanOrEqual(160);
  });

  it("汇合标签与节点有留白，长名称获得更多空间", () => {
    const side = boxes({ a: box(900, 180), b: box(0, 0), c: box(0, 300) });
    const into = [edge("ba", "b", "a", "supports"), edge("ca", "c", "a", "supports")];
    const short = routeEdges(into, side, { bundle: true, relationLabels: { supports: "支持" } }).edges;
    const long = routeEdges(into, side, { bundle: true, relationLabels: { supports: "为研究结论提供支持" } }).edges;
    const labelled = [...short.values()].find(r => r.label === "trunk")!;
    expect(labelled.targetX - labelled.labelX!).toBeGreaterThanOrEqual(30);
    expect(long.get("ba")!.targetJunction!.x).toBeLessThan(short.get("ba")!.targetJunction!.x);
  });

  it.each([
    { side: "left", opposite: "right", a: box(230, 100), b: box(0, 20), c: box(0, 160) },
    { side: "right", opposite: "left", a: box(0, 100), b: box(230, 20), c: box(230, 160) },
    { side: "top", opposite: "bottom", a: box(100, 120), b: box(0, 0), c: box(220, 0) },
    { side: "bottom", opposite: "top", a: box(100, 0), b: box(0, 120), c: box(220, 120) },
  ] as const)("节点靠近时，$side 面汇合标签仍与所有节点留出间隔", ({ side, opposite, a, b, c }) => {
    const nodeBoxes = boxes({ a, b, c });
    const into = [edge("ba", "b", "a", "supports"), edge("ca", "c", "a", "supports")]
      .map(e => ({ ...e, sourceSide: opposite, targetSide: side }));
    for (const label of ["支持", "为研究结论提供支持"]) {
      const { edges } = routeEdges(into, nodeBoxes, { bundle: true, relationLabels: { supports: label } });
      const labels = [...edges.values()].filter(r => r.label === "trunk");
      expect(labels).toHaveLength(1);
      const at = labels[0]!;
      expectLabelOnRoute(at);
      const halfWidth = (at.labelMaxWidth ?? (label.length * 14 + 8)) / 2;
      for (const node of nodeBoxes.values()) {
        const separated = at.labelX! + halfWidth <= node.x - 8 || at.labelX! - halfWidth >= node.x + node.width + 8 ||
          at.labelY! + 11 <= node.y - 8 || at.labelY! - 11 >= node.y + node.height + 8;
        expect(separated).toBe(true);
      }
    }
  });

  it("近距离有足够空隙时保持在公共主干上，不向线外偏移", () => {
    const nodeBoxes = boxes({ a: box(310, 100), b: box(0, 0), c: box(0, 200) });
    const into = [edge("ba", "b", "a"), edge("ca", "c", "a")]
      .map(e => ({ ...e, sourceSide: "right" as const, targetSide: "left" as const }));
    const { edges } = routeEdges(into, nodeBoxes, { bundle: true, relationLabels: { supports: "支持" } });
    const labelled = [...edges.values()].find(r => r.label === "trunk")!;
    expectLabelOnRoute(labelled);
    expect(labelled.labelY).toBeCloseTo(labelled.targetY);
    expect(labelled.labelX).toBeGreaterThanOrEqual(labelled.targetJunction!.x);
    expect(labelled.labelMaxWidth).toBeUndefined();
  });

  it("连线中部有障碍时文字留在公共主干上，不压障碍", () => {
    const nodeBoxes = boxes({ a: box(900, 100), b: box(0, 0), c: box(0, 200), obstacle: box(500, 110) });
    const into = [edge("ba", "b", "a"), edge("ca", "c", "a")]
      .map(e => ({ ...e, sourceSide: "right" as const, targetSide: "left" as const }));
    const { edges } = routeEdges(into, nodeBoxes, { bundle: true, relationLabels: { supports: "支持" } });
    const labelled = [...edges.values()].find(r => r.label === "trunk")!;
    expectLabelOnRoute(labelled);
    expect(labelled.labelX! - 18).toBeGreaterThanOrEqual(500 + 190 + 8);
    expect(labelled.labelY).toBeCloseTo(labelled.targetY);
  });

  it("密集的双端合并标签互相避让，且每组仍只显示一次", () => {
    const nodeBoxes = boxes({ s1: box(0, 0), s2: box(0, 120), t1: box(350, 0), t2: box(350, 120) });
    const cross = [edge("11", "s1", "t1"), edge("12", "s1", "t2"), edge("21", "s2", "t1"), edge("22", "s2", "t2")]
      .map(e => ({ ...e, sourceSide: "right" as const, targetSide: "left" as const }));
    const { edges } = routeEdges(cross, nodeBoxes, { bundle: true, relationLabels: { supports: "支持" } });
    const labels = [...edges.values()].filter(r => r.label === "trunk");
    expect(labels).toHaveLength(4);
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const required = ((labels[i]!.labelMaxWidth ?? 36) + (labels[j]!.labelMaxWidth ?? 36)) / 2 + 6;
        expect(Math.abs(labels[i]!.labelX! - labels[j]!.labelX!) >= required || Math.abs(labels[i]!.labelY! - labels[j]!.labelY!) >= 28, JSON.stringify(labels)).toBe(true);
      }
    }
  });

  it("多条线指向同一节点时在终点那一面合并", () => {
    const into = [edge("ba", "b", "a", "supports"), edge("ca", "c", "a", "supports"), edge("da", "d", "a", "supports")];
    const flipped = boxes({ a: box(300, 300), b: box(0, 0), c: box(600, 0), d: box(900,0) });
    const { edges } = routeEdges(into, flipped, { bundle: true });
    expect(edges.get("ba")!.targetJunction).toEqual(edges.get("ca")!.targetJunction);
    expect(edges.get("ba")!.targetJunction!.y).toBeLessThan(edges.get("ba")!.targetY);
    expect([edges.get("ba")!.label, edges.get("ca")!.label].sort()).toEqual(["none", "trunk"]);
  });

  it("同一关系一进一出也共用主干", () => {
    const nodeBoxes = boxes({
      a: box(300, 0),
      c: box(300, 300),
      b: box(0, 600),
    });
    const { edges } = routeEdges(
      [
        { ...edge("ac", "a", "c", "supports"), targetSide: "top" as const },
        { ...edge("cb", "c", "b", "supports"), sourceSide: "top" as const },
      ],
      nodeBoxes,
      { bundle: true, relationLabels: { supports: "支持" } },
    );
    expect(edges.get("ac")!.targetJunction).toEqual(edges.get("cb")!.sourceJunction);
    expect([edges.get("ac")!.label, edges.get("cb")!.label].sort()).toEqual([
      "none",
      "trunk",
    ]);
  });

  it("两端各有两条同类线时也合并短主干", () => {
    // s1、s2 都用 supports 指向 t1、t2：起点两组、终点两组。
    // 上下距离比左右大，斜向的线也走上下面。
    const grid = boxes({ s1: box(0, 0), s2: box(600, 0), t1: box(0, 800), t2: box(600, 800) });
    const cross = [
      edge("11", "s1", "t1", "supports"),
      edge("12", "s1", "t2", "supports"),
      edge("21", "s2", "t1", "supports"),
      edge("22", "s2", "t2", "supports"),
    ];
    const { edges } = routeEdges(cross, grid, { bundle: true });
    const labels = [...edges.values()].filter((r) => r.label === "trunk");
    const at = new Set(labels.map((r) => `${r.labelX},${r.labelY}`));
    expect(labels.length).toBe(4);
    expect(at.size).toBe(4);
    expect([...edges.values()].every(r => r.sourceJunction && r.targetJunction)).toBe(true);
  });
});

describe("关系名不叠在一起", () => {
  it("两条线交叉、中点重合时，第二个标签沿自己的线挪开", () => {
    // 截图里的情况：左边两个主张，右边两个理由，各连一条，上下顺序相反所以交叉。
    const cross = boxes({ c1: box(0, 0), c2: box(0, 200), w1: box(500, 0), w2: box(500, 200) });
    const { edges } = routeEdges(
      [edge("a", "w1", "c2", "supports"), edge("b", "w2", "c1", "supports")],
      cross,
    );
    const a = edges.get("a")!;
    const b = edges.get("b")!;
    const apart = Math.abs(a.labelX! - b.labelX!) >= 68 || Math.abs(a.labelY! - b.labelY!) >= 22;
    expect(apart).toBe(true);
  });

  it("不冲突时标在线的中点", () => {
    const { edges } = routeEdges([edge("e", "a", "b")], boxes({ a: box(0, 0), b: box(0, 300) }));
    const e = edges.get("e")!;
    expect(e.labelY).toBeCloseTo((e.sourceY + e.targetY) / 2);
  });
});

describe("排版减少交叉", () => {
  it("一对一的两组不会被排成交叉", () => {
    // 根下面两个主张，每个主张各有一个理由；理由的初始顺序故意和主张相反。
    const links = [
      { source: "r", target: "c1", relation: "contains" },
      { source: "r", target: "c2", relation: "contains" },
      { source: "w2", target: "c2", relation: "supports" },
      { source: "w1", target: "c1", relation: "supports" },
    ];
    const placed = treeLayout(["r", "c1", "c2", "w2", "w1"], links, "vertical");
    const x = new Map(placed.map((p) => [p.nodeId, p.x]));
    expect(Math.sign(x.get("c1")! - x.get("c2")!)).toBe(Math.sign(x.get("w1")! - x.get("w2")!));
  });
});

describe("曲线程度", () => {
  it("控制点沿连接面法线伸出，长度是两端距离乘曲线程度；0 时就是直线", () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 200 };
    expect(bezierControls(from, "bottom", to, "top", 0.5)).toEqual([
      { x: 0, y: 100 },
      { x: 100, y: 100 },
    ]);
    expect(bezierControls(from, "bottom", to, "top", 0)).toEqual([from, to]);
  });

  it("设置里的曲线程度限制在 0～1，默认 0.5", () => {
    expect(sanitizeSettings({}).canvas.curvature).toBe(0.5);
    expect(sanitizeSettings({ canvas: { curvature: 3 } }).canvas.curvature).toBe(1);
    expect(sanitizeSettings({ canvas: { curvature: "x" } }).canvas.curvature).toBe(0.5);
  });
});

describe("中间有节点挡着时绕行", () => {
  // 截图里的情况：总问题在下，RQ2 在中间，RQ1 在上，三个节点竖着排成一列。
  // RQ2 略微偏左，从右边绕。
  const column = boxes({ q0: box(0, 400), rq2: box(-5, 200), rq1: box(0, 0) });

  it("直走会穿过中间的节点时，两端改走同一侧，弧线越过挡路节点", () => {
    const { edges } = routeEdges([edge("e", "q0", "rq1", "contains")], column);
    const route = edges.get("e")!;
    expect([route.sourceSide, route.targetSide]).toEqual(["right", "right"]);
    // 最外点在三个节点右边缘之外。
    expect(route.bulge).toBeGreaterThan(190);
  });

  it("挡路的节点偏右时往左绕", () => {
    const { edges } = routeEdges(
      [edge("e", "q0", "rq1")],
      boxes({ q0: box(0, 400), rq2: box(60, 200), rq1: box(0, 0) }),
    );
    expect(edges.get("e")!.sourceSide).toBe("left");
    expect(edges.get("e")!.bulge).toBeLessThan(0);
  });

  it("上下排版里连到同一层远处的节点不绕：曲线从上面进去，不经过同层的兄弟节点", () => {
    const row: Record<string, NodeBox> = { root: box(1000, 0) };
    for (let i = 0; i < 6; i++) row[`c${i}`] = box(i * 250, 170);
    const { edges } = routeEdges([edge("e", "root", "c0", "contains")], boxes(row));
    expect(edges.get("e")).toMatchObject({ sourceSide: "bottom", targetSide: "top" });
    expect(edges.get("e")!.bulge).toBeUndefined();
  });

  it("相邻的节点之间不绕", () => {
    const { edges } = routeEdges([edge("e", "q0", "rq2")], column);
    expect(edges.get("e")).toMatchObject({ sourceSide: "top", targetSide: "bottom" });
    expect(edges.get("e")!.bulge).toBeUndefined();
  });

  it("手动固定了连接面时不绕", () => {
    const { edges } = routeEdges([{ ...edge("e", "q0", "rq1"), sourceSide: "top" as const }], column);
    expect(edges.get("e")!.sourceSide).toBe("top");
    expect(edges.get("e")!.bulge).toBeUndefined();
  });

  it("绕行的线和直走的线不在同一面，不会被合并成一根", () => {
    const { edges } = routeEdges(
      [edge("a", "q0", "rq1", "contains"), edge("b", "q0", "rq2", "contains")],
      column,
      { bundle: true },
    );
    expect(edges.get("a")!.sourceJunction).toBeUndefined();
    expect(edges.get("b")!.sourceJunction).toBeUndefined();
    expect(edges.get("a")!.sourceSide).not.toBe(edges.get("b")!.sourceSide);
  });
});

describe("手动固定连接面", () => {
  const pair = boxes({ a: box(0, 0), b: box(400, 0) });

  it("固定的一端不随位置变化，另一端仍自动", () => {
    const { edges, sides } = routeEdges(
      [{ ...edge("e", "a", "b", "supports"), sourceSide: "top" }],
      pair,
    );
    expect(edges.get("e")).toMatchObject({ sourceSide: "top", targetSide: "left" });
    expect(edges.get("e")!.sourceY).toBe(0);
    expect(sides.get("a")).toEqual({ top: ["supports"] });
  });

  it("固定到同一面的线和自动的线一起均分", () => {
    const three = boxes({ a: box(0, 0), b: box(400, 0), c: box(400, 200) });
    const { sides } = routeEdges(
      [
        { ...edge("1", "a", "b", "supports"), sourceSide: "bottom" },
        edge("2", "a", "c", "informs"),
      ],
      three,
    );
    expect(sides.get("a")!.bottom).toHaveLength(1);
    expect(sides.get("a")!.right).toEqual(["informs"]);
  });

  it("isSide 只接受四个面", () => {
    expect(isSide("left")).toBe(true);
    for (const value of ["auto", "", null, undefined, 1]) expect(isSide(value)).toBe(false);
  });
});

describe("拖线时的连接面转成固定设置", () => {
  const node = (id: string, extra: object = {}) =>
    ({ id, projectId: "p", type: "Idea", ...extra }) as GraphNode;
  const sides = { start: "right", end: "left" } as const;

  it("普通关系按拖动方向保存", () => {
    const a = node("a");
    const op = connectionToOperation(a, node("b"), "supports");
    expect(anchorForConnection(op, "x", a, sides)).toEqual({
      edgeKey: "edge:x",
      sourceSide: "right",
      targetSide: "left",
    });
  });

  it("从普通节点拖向证据时对调，因为证据总在起点", () => {
    const claim = node("c");
    const evidence = node("e", { type: "EvidenceRecord", evidenceId: "ev" });
    const op = connectionToOperation(claim, evidence, "supports");
    expect(anchorForConnection(op, "x", claim, sides)).toEqual({
      edgeKey: "evidenceLink:x",
      sourceSide: "left",
      targetSide: "right",
    });
  });

  it("从证据拖出时不对调", () => {
    const claim = node("c");
    const evidence = node("e", { type: "EvidenceRecord", evidenceId: "ev" });
    const op = connectionToOperation(evidence, claim, "supports");
    expect(anchorForConnection(op, "x", evidence, sides)).toMatchObject({ sourceSide: "right" });
  });

  it("从普通节点拖向文献时也对调", () => {
    const claim = node("c");
    const paper = node("p1", { type: "Paper", paperLibrary: "u", paperItemKey: "K" });
    const op = connectionToOperation(claim, paper, "cites");
    expect(anchorForConnection(op, "x", claim, sides)).toEqual({
      edgeKey: "paperLink:x",
      sourceSide: "left",
      targetSide: "right",
    });
  });

  it("没有连接面时不保存", () => {
    const a = node("a");
    const op = connectionToOperation(a, node("b"), "supports");
    expect(anchorForConnection(op, "x", a, { start: null, end: null })).toBeNull();
  });
});

describe("排版方向", () => {
  const links = [
    { source: "r", target: "a" },
    { source: "r", target: "b" },
  ];
  const by = (positions: ReturnType<typeof treeLayout>) =>
    Object.fromEntries(positions.map((p) => [p.nodeId, p]));

  it("左右排版时父节点在左，子节点同列不重叠", () => {
    const p = by(treeLayout(["r", "a", "b"], links, "horizontal"));
    expect(p.r!.x).toBeLessThan(p.a!.x);
    expect(p.a!.x).toBe(p.b!.x);
    expect(p.a!.y).not.toBe(p.b!.y);
    expect(p.r!.y).toBe((p.a!.y + p.b!.y) / 2);
  });

  it("排版结果配合走线：外侧斜向的子节点也走同一方向的面", () => {
    const ids = ["r", "a", "b", "c", "d", "e"];
    const fan = ids.slice(1).map((target) => ({ source: "r", target }));
    for (const [direction, side] of [
      ["vertical", "bottom"],
      ["horizontal", "right"],
    ] as const) {
      const map = new Map(treeLayout(ids, fan, direction).map((p) => [p.nodeId, box(p.x, p.y)]));
      const routed = routeEdges(
        fan.map((f) => edge(f.target, f.source, f.target)),
        map,
      );
      for (const { target } of fan) expect(routed.edges.get(target)!.sourceSide).toBe(side);
    }
  });

  it("手动拖乱后判断不出方向，按空隙大的方向走", () => {
    const map = boxes({ a: box(0, 0), b: box(500, 110), c: box(40, 600) });
    const routed = routeEdges([edge("1", "a", "b"), edge("2", "a", "c")], map);
    expect(routed.edges.get("1")!.sourceSide).toBe("right");
    expect(routed.edges.get("2")!.sourceSide).toBe("bottom");
  });

  it("摊得很宽的图默认改用左右排版", () => {
    const ids = ["r", ...Array.from({ length: 12 }, (_, i) => `c${i}`)];
    const fan = ids.slice(1).map((target) => ({ source: "r", target }));
    const p = by(compactLayout(ids, fan));
    expect(p.c0!.x).toBe(p.c1!.x);
    expect(p.c0!.y).not.toBe(p.c1!.y);
  });

  it("深而窄的图保持上下排版", () => {
    const p = by(
      compactLayout(["a", "b", "c"], [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ]),
    );
    expect(p.a!.y).toBeLessThan(p.b!.y);
  });
});
