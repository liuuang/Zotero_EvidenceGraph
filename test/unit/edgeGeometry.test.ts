import { describe, expect, it, vi } from "vitest";
import { edgeGeometry, sampleEdgeRoute } from "../../src/ui/edgeGeometry";
import { routeEdges, pointAlongPolyline, smoothObstaclePath, type Point, type EdgeRoute } from "../../src/domain/edgeRouting";

/** 独立解析实际 SVG 的绘制命令，不使用路由器的曲线采样实现。 */
function drawnPoints(path: string): Point[] {
  const tokens = path.match(/[MLCQ]|[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)!;
  const points: Point[] = [];
  let i = 0; let from = { x: 0, y: 0 };
  const next = () => ({ x: Number(tokens[i++]!), y: Number(tokens[i++]!) });
  while (i < tokens.length) {
    const command = tokens[i++]!;
    const a = next();
    if (command === "M" || command === "L") { points.push(a); from = a; continue; }
    const b = next();
    const end = command === "C" ? next() : b;
    for (let step = 1; step <= 200; step++) {
      const t = step / 200; const u = 1 - t;
      const axis = (key: "x" | "y") => command === "C"
        ? u ** 3 * from[key] + 3 * u * u * t * a[key] + 3 * u * t * t * b[key] + t ** 3 * end[key]
        : u * u * from[key] + 2 * u * t * a[key] + t * t * end[key];
      points.push({ x: axis("x"), y: axis("y") });
    }
    from = end;
  }
  return points;
}

const node = (x: number, y: number) => ({ x, y, width: 190, height: 70 });
const distance = (p: Point, a: Point, b: Point) => {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
};
function expectOnDrawnPath(route: EdgeRoute, style: string) {
  const points = drawnPoints(edgeGeometry(route, style, 0.25).path);
  const at = { x: route.labelX!, y: route.labelY! };
  expect(Math.min(...points.slice(1).map((p, i) => distance(at, points[i]!, p)))).toBeLessThan(0.01);
}

describe("默认曲线的纯计算采样", () => {
  it("普通曲线、同侧绕行和共用主干在100%缩放下偏离实际SVG小于0.25px", () => {
    const base: EdgeRoute = {
      sourceX: 0,
      sourceY: 0,
      targetX: 1800,
      targetY: 700,
      sourceSide: "right",
      targetSide: "left",
      label: "own",
    };
    const values: EdgeRoute[] = [
      base,
      { ...base, targetX: 40, targetY: 700 },
      { ...base, sourceSide: "bottom", targetSide: "top" },
      { ...base, targetX: 0, targetY: 300, targetSide: "right", bulge: 1200 },
      {
        ...base,
        sourceX: -80,
        sourceJunction: { x: 0, y: 0 },
        targetJunction: { x: 1800, y: 620 },
      },
    ];
    const createElementNS = vi.fn(() => {
      throw new Error("unexpected native sampling");
    });
    vi.stubGlobal("document", { createElementNS });
    try {
      for (const value of values) {
        for (const curvature of [0.25, 0.5, 1]) {
          const sampled = sampleEdgeRoute(value, "bezier", curvature);
          const actual = drawnPoints(edgeGeometry(value, "bezier", curvature).path);
          const maximum = Math.max(
            ...actual.map((p) =>
              Math.min(...sampled.slice(1).map((q, i) => distance(p, sampled[i]!, q))),
            ),
          );
          expect(maximum).toBeLessThan(0.25);
          expect(sampleEdgeRoute(value, "bezier", curvature)).toBe(sampled);
          expect(sampled[0]).toEqual({ x: value.sourceX, y: value.sourceY });
          expect(sampled.at(-1)).toEqual({ x: value.targetX, y: value.targetY });
        }
      }
      expect(createElementNS).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("避障平滑曲线复用smoothSamples，包含主干并贴合实际SVG小于0.25px", () => {
    const waypoints = [
      { x: 80, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: -100 },
      { x: 740, y: -100 },
      { x: 740, y: 0 },
      { x: 820, y: 0 },
    ];
    const smooth = smoothObstaclePath(waypoints, []);
    const value: EdgeRoute = {
      sourceX: 0,
      sourceY: 0,
      targetX: 900,
      targetY: 0,
      sourceSide: "right",
      targetSide: "left",
      label: "own",
      sourceJunction: waypoints[0],
      targetJunction: waypoints.at(-1),
      waypoints,
      smoothPath: smooth.path,
      smoothSamples: smooth.samples,
    };
    const sampled = sampleEdgeRoute(value, "bezier", 0.5);
    expect(sampled.slice(1, -1)).toEqual(value.smoothSamples);
    const actual = drawnPoints(edgeGeometry(value, "bezier", 0.5).path);
    const maximum = Math.max(
      ...actual.map((p) =>
        Math.min(...sampled.slice(1).map((q, i) => distance(p, sampled[i]!, q))),
      ),
    );
    expect(maximum).toBeLessThan(0.25);
  });
});

describe("关系名始终落在实际绘制的线上", () => {
  it.each(["bezier", "step", "straight"])("%s 线型在不同长短和弯曲下均沿线定位", style => {
    for (const gap of [40, 120, 500, 1800]) {
      const boxes = new Map([["a", node(190 + gap, 0)], ["b", node(0, 400)], ["c", node(0, 540)]]);
      const routes = routeEdges([
        { id: "ba", source: "b", target: "a", relation: "supports", sourceSide: "right", targetSide: "left" },
        { id: "ca", source: "c", target: "a", relation: "supports", sourceSide: "right", targetSide: "left" },
      ], boxes, { bundle: true, relationLabels: { supports: "支持" },
        samplePath: route => {
          const points = drawnPoints(edgeGeometry(route, style, 0.25).path);
          return Array.from({ length: 161 }, (_, i) => pointAlongPolyline(points, i / 160));
        } });
      const labels = [...routes.edges.values()].filter(route => route.label === "trunk");
      expect(labels).toHaveLength(1);
      expectOnDrawnPath(labels[0]!, style);
      // 合并标签在汇合后的公共主干上，所以靠近终点那一段，而不是代表分支的中点。
      expect(labels[0]!.labelY).toBeCloseTo(labels[0]!.targetY);
    }
  });

  it("避障曲线的标签按最终绕行路径定位", () => {
    const routes = routeEdges([{ id: "ba", source: "b", target: "a", relation: "supports" }],
      new Map([["b", node(0, 0)], ["a", node(900, 0)], ["obstacle", node(450, 0)]]), {
        relationLabels: { supports: "支持" },
        samplePath: route => drawnPoints(edgeGeometry(route, "bezier", 0.25).path),
      });
    const route = routes.edges.get("ba")!;
    expect(route.waypoints).toBeDefined();
    expectOnDrawnPath(route, "bezier");
  });

  it("形状过渡的关系名按当前可见折线弧长定位", () => {
    const points = [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 100 }];
    expect(pointAlongPolyline(points, 0.5)).toEqual({ x: 50, y: 100 });
    expect(pointAlongPolyline(points, 0)).toEqual(points[0]);
    expect(pointAlongPolyline(points, 1)).toEqual(points[2]);
  });

  it("同侧绕行的关系名也位于最终曲线上", () => {
    const route: EdgeRoute = { sourceX: 0, sourceY: 0, targetX: 0, targetY: 300, sourceSide: "right", targetSide: "right", bulge: 180, label: "own" };
    const geometry = edgeGeometry(route, "bezier", 0.25);
    const points = drawnPoints(geometry.path);
    expect(Math.min(...points.map(point => Math.hypot(point.x - geometry.x, point.y - geometry.y)))).toBeLessThan(0.01);
    expect(geometry.x).toBe(180);
    expect(geometry.y).toBe(150);
  });

  it("短线的长关系名紧凑显示，位置仍在线上", () => {
    const routes = routeEdges([
      { id: "ba", source: "b", target: "a", relation: "supports", sourceSide: "right", targetSide: "left" },
      { id: "ca", source: "c", target: "a", relation: "supports", sourceSide: "right", targetSide: "left" },
    ], new Map([["a", node(230, 70)], ["b", node(0, 0)], ["c", node(0, 140)]]), {
      bundle: true, relationLabels: { supports: "为研究结论提供支持" },
      samplePath: route => drawnPoints(edgeGeometry(route, "bezier", 0.25).path),
    });
    const labelled = [...routes.edges.values()].find(route => route.label === "trunk")!;
    expect(labelled.labelMaxWidth).toBeGreaterThanOrEqual(24);
    expect(labelled.labelMaxWidth).toBeLessThan(14 * 9 + 8);
    expectOnDrawnPath(labelled, "bezier");
  });
});
