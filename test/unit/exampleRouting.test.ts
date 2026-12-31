import { expect, it } from "vitest";
import { exampleOps } from "../../src/domain/example";
import { treeLayout } from "../../src/domain/layout";
import {
  bezierAt,
  bezierControls,
  routeEdges,
  segmentHitsBox,
  type Point,
} from "../../src/domain/edgeRouting";

it("默认示例左右排版的路由质量", () => {
  let next = 0;
  const { ops } = exampleOps(() => String(++next), {
    library: "user",
    itemKey: "EXAMPLE",
    title: "示例",
  });
  const nodes = ops.flatMap((op) => (op.kind === "node.create" ? [op.value] : []));
  const evidence = new Map(
    nodes.filter((n) => n.evidenceId).map((n) => [n.evidenceId, n.id]),
  );
  const paper = nodes.find((n) => n.type === "Paper")!;
  const links = ops.flatMap((op) => {
    if (op.kind === "edge.create" && op.value.type !== "contains")
      return [
        { source: op.value.sourceId, target: op.value.targetId, relation: op.value.type },
      ];
    if (op.kind === "evidenceLink.create")
      return [
        {
          source: evidence.get(op.value.evidenceId)!,
          target: op.value.nodeId,
          relation: op.value.relation,
        },
      ];
    return [];
  });
  for (const id of evidence.values())
    links.push({ source: id, target: paper.id, relation: "cites" });
  const positions = treeLayout(
    nodes.map((n) => n.id),
    links,
    "horizontal",
  );
  const boxes = new Map(
    positions.map((p) => [p.nodeId, { ...p, width: 190, height: 90 }]),
  );
  const edges = links.map((e, i) => ({ ...e, id: String(i) }));
  const routing = routeEdges(edges, boxes, { bundle: true });
  const paths = edges.map((e) => {
    const r = routing.edges.get(e.id)!;
    const start = { x: r.sourceX, y: r.sourceY },
      end = { x: r.targetX, y: r.targetY };
    if (r.smoothSamples) return [start, ...r.smoothSamples, end];
    if (r.waypoints) return [start, ...r.waypoints, end];
    const from = r.sourceJunction ?? start,
      to = r.targetJunction ?? end;
    let [a, b] = bezierControls(from, r.sourceSide, to, r.targetSide, 0.5);
    if (r.bulge !== undefined) {
      const horizontal = r.sourceSide === "left" || r.sourceSide === "right";
      const k = (8 * r.bulge - (horizontal ? from.x + to.x : from.y + to.y)) / 6;
      a = horizontal ? { x: k, y: from.y } : { x: from.x, y: k };
      b = horizontal ? { x: k, y: to.y } : { x: to.x, y: k };
    }
    return [
      start,
      ...Array.from({ length: 41 }, (_, i) => bezierAt(from, a, b, to, i / 40)),
      end,
    ];
  });
  const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let crossings = 0;
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]!,
        b = edges[j]!;
      if (
        a.source === b.source ||
        a.target === b.target ||
        a.source === b.target ||
        a.target === b.source
      )
        continue;
      if (
        paths[i]!.some(
          (p, k) =>
            k > 0 &&
            paths[j]!.some(
              (q, l) =>
                l > 0 &&
                cross(paths[i]![k - 1]!, p, paths[j]![l - 1]!) *
                  cross(paths[i]![k - 1]!, p, q) <
                  0 &&
                cross(paths[j]![l - 1]!, q, paths[i]![k - 1]!) *
                  cross(paths[j]![l - 1]!, q, p) <
                  0,
            ),
        )
      )
        crossings++;
    }
  const sideExits = edges.filter(
    (e) =>
      boxes.get(e.target)!.x > boxes.get(e.source)!.x &&
      !["right"].includes(routing.edges.get(e.id)!.sourceSide),
  ).length;
  const longest = Math.round(
    Math.max(
      ...paths.map((path) =>
        path.reduce(
          (sum, p, i) =>
            i ? sum + Math.hypot(p.x - path[i - 1]!.x, p.y - path[i - 1]!.y) : 0,
          0,
        ),
      ),
    ),
  );
  const hits = (paths: Point[][]) =>
    paths.reduce(
      (sum, path, i) =>
        sum +
        [...boxes].filter(
          ([id, box]) =>
            id !== edges[i]!.source &&
            id !== edges[i]!.target &&
            path.some((p, k) => k > 0 && segmentHitsBox(path[k - 1]!, p, box)),
        ).length,
      0,
    );
  const baseline = routeEdges(edges, boxes, { bundle: true, avoidObstacles: false });
  const baselinePaths = edges.map((e) => {
    const r = baseline.edges.get(e.id)!,
      a = r.sourceJunction ?? { x: r.sourceX, y: r.sourceY },
      b = r.targetJunction ?? { x: r.targetX, y: r.targetY };
    const [c, d] = bezierControls(a, r.sourceSide, b, r.targetSide, 0.5);
    return [
      { x: r.sourceX, y: r.sourceY },
      ...Array.from({ length: 41 }, (_, i) => bezierAt(a, c, d, b, i / 40)),
      { x: r.targetX, y: r.targetY },
    ];
  });
  const nodeHits = hits(paths),
    baselineHits = hits(baselinePaths);
  console.log("默认示例路由指标", {
    crossings,
    sideExits,
    longest,
    baselineHits,
    nodeHits,
  });
  expect(nodeHits).toBe(0);
  // 调整前同一示例：12 对交叉、1 条错误侧面引出、最长 747px。
  expect(crossings).toBeLessThanOrEqual(11);
  expect(sideExits).toBe(0);
  // 避开节点需要额外转弯，限制绕行幅度。
  expect(longest).toBeLessThanOrEqual(580);
});
