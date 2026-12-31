import { describe, expect, it } from "vitest";
import {
  routeEdges,
  type NodeBox,
  type RouteInput,
  type Routing,
} from "../../src/domain/edgeRouting";
import {
  liveRouteScope,
  mergeLiveRouting,
  sameRouteGeometry,
} from "../../src/ui/canvasDrag";

function random(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function graph(seed: number) {
  const r = random(seed * 7919);
  const count = 10 + Math.floor(r() * 40);
  const boxes = new Map<string, NodeBox>();
  for (let i = 0; i < count; i++) {
    boxes.set(`n${i}`, {
      x: Math.round(r() * 2200),
      y: Math.round(r() * 1400),
      width: 190,
      height: 70,
    });
  }
  const edges: RouteInput[] = [];
  for (let i = 0; i < count * 1.5; i++) {
    const a = Math.floor(r() * count);
    const b = r() < 0.4 ? 0 : Math.floor(r() * count);
    if (a !== b) {
      edges.push({
        id: `e${i}`,
        source: `n${a}`,
        target: `n${b}`,
        relation: r() < 0.6 ? "supports" : "qualifies",
      });
    }
  }
  return {
    boxes,
    edges,
    moving: new Set([`n${Math.floor(r() * count)}`]),
  };
}

const options = {
  bundle: true,
  curvature: 0.5,
  avoidObstacles: true,
  skipLabels: true,
  relationLabels: { supports: "支持", qualifies: "条件" },
};

describe("拖动中的局部路由", () => {
  it("停稳后的可选重搜仅覆盖被移动端点和受遮挡的线", () => {
    const edges = [
      { id: "moved", source: "a", target: "b" },
      { id: "neighbor", source: "b", target: "c" },
      { id: "blocked", source: "d", target: "e" },
      { id: "other", source: "e", target: "f" },
    ];
    const scope = liveRouteScope(edges, new Set(["a"]), new Set(["blocked"]));
    expect(scope.output).toEqual(new Set(["moved", "neighbor", "blocked", "other"]));
    expect(scope.directlyAffected).toEqual(new Set(["moved", "blocked"]));
  });

  it("需要更新的线和全量路由完全一致", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { boxes, edges, moving } = graph(seed);
      const scope = liveRouteScope(edges, moving);
      const full = routeEdges(edges, boxes, options);
      const live = routeEdges(scope.input, boxes, {
        ...options,
        obstacleEdges: scope.output,
      });
      for (const id of scope.output) {
        expect(
          sameRouteGeometry(full.edges.get(id)!, live.edges.get(id)!),
          `seed ${seed} ${id}`,
        ).toBe(true);
      }
    }
  }, 120_000);

  it("形状没变时沿用旧对象", () => {
    const { boxes, edges, moving } = graph(3);
    const scope = liveRouteScope(edges, moving);
    const base: Routing = routeEdges(edges, boxes, options);
    expect(
      mergeLiveRouting(
        base,
        routeEdges(scope.input, boxes, {
          ...options,
          obstacleEdges: scope.output,
        }),
        scope,
      ),
    ).toBe(base);
  });

  it("只有变化的线换新对象", () => {
    const { boxes, edges, moving } = graph(5);
    const scope = liveRouteScope(edges, moving);
    const base: Routing = routeEdges(edges, boxes, options);
    const id = [...moving][0]!;
    boxes.set(id, { ...boxes.get(id)!, x: boxes.get(id)!.x + 40 });
    const next = mergeLiveRouting(
      base,
      routeEdges(scope.input, boxes, {
        ...options,
        obstacleEdges: scope.output,
      }),
      scope,
    );
    for (const edge of edges) {
      if (!scope.output.has(edge.id)) {
        expect(next.edges.get(edge.id)).toBe(base.edges.get(edge.id));
      }
    }
  });
});
