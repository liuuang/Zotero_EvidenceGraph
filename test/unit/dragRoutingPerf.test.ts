import { describe, expect, it } from "vitest";
import {
  routeEdges,
  type NodeBox,
  type RouteInput,
} from "../../src/domain/edgeRouting";
import { liveRouteScope, mergeLiveRouting } from "../../src/ui/canvasDrag";

const options = {
  bundle: true,
  curvature: 0.5,
  avoidObstacles: true,
  skipLabels: true,
  relationLabels: { supports: "支持" },
};

function boxesFor(count: number) {
  const boxes = new Map<string, NodeBox>();
  const columns = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) {
    boxes.set(`n${i}`, {
      x: (i % columns) * 260,
      y: Math.floor(i / columns) * 150,
      width: 190,
      height: 70,
    });
  }
  return boxes;
}

function measure(name: string, boxes: Map<string, NodeBox>, edges: RouteInput[]) {
  const moving = new Set(["n0"]);
  const scope = liveRouteScope(edges, moving);
  const base = routeEdges(edges, boxes, options);
  const timings: number[] = [];
  for (let i = 0; i < 60; i++) {
    const moved = new Map(boxes);
    const start = moved.get("n0")!;
    moved.set("n0", { ...start, x: start.x + i * 2, y: start.y + i });
    const at = performance.now();
    const live = routeEdges(scope.input, moved, {
      ...options,
      obstacleEdges: scope.output,
    });
    const merged = mergeLiveRouting(base, live, scope);
    timings.push(performance.now() - at);
    expect(merged.edges.size).toBeGreaterThan(0);
  }
  const total = timings.reduce((sum, value) => sum + value, 0);
  console.info(
    `${name}: avg=${(total / timings.length).toFixed(2)}ms max=${Math.max(...timings).toFixed(2)}ms`,
  );
}

describe("拖动局部路由性能回归", () => {
  it("28 节点树", () => {
    const boxes = boxesFor(28);
    const edges = Array.from({ length: 27 }, (_, i) => ({
      id: `e${i}`,
      source: String(Math.floor(i / 4)),
      target: String(i + 1),
      relation: "supports",
    })).map((edge) => ({
      ...edge,
      source: `n${edge.source}`,
      target: `n${edge.target}`,
    }));
    measure("28节点树", boxes, edges);
  });

  it("80 节点、中心度 20", () => {
    const boxes = boxesFor(80);
    const edges = Array.from({ length: 20 }, (_, i) => ({
      id: `e${i}`,
      source: "n0",
      target: `n${i + 1}`,
      relation: "supports",
    }));
    measure("80节点中心度20", boxes, edges);
  });
});
