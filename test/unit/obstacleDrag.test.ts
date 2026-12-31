import { describe, expect, it, vi } from "vitest";
import {
  routeEdges,
  sampleRoutePath,
  type NodeBox,
  type RouteInput,
} from "../../src/domain/edgeRouting";
import {
  liveRouteScope,
  mergeLiveRouting,
  ObstacleDragScope,
  sameRouteGeometry,
} from "../../src/ui/canvasDrag";
import { RouteMotionController, routeMode } from "../../src/ui/routeMotion";

const edges: RouteInput[] = [
  { id: "ab", source: "a", target: "b", relation: "supports" },
];
const routingOptions = { bundle: true, avoidObstacles: true, skipLabels: true };
const boxesFor = (y: number) =>
  new Map<string, NodeBox>([
    ["a", { x: 0, y: 0, width: 190, height: 90 }],
    ["b", { x: 900, y: 0, width: 190, height: 90 }],
    ["c", { x: 400, y, width: 190, height: 90 }],
  ]);

describe("未连接节点作为拖动障碍", () => {
  it("孤立C进入A-B连线时，局部避障立即算出与全量一致的路径", () => {
    const moving = new Set(["c"]),
      original = boxesFor(250),
      moved = boxesFor(0);
    const base = routeEdges(edges, original, routingOptions);
    expect(routeMode(base.edges.get("ab")!)).toBe("direct");
    expect(liveRouteScope(edges, moving).input).toHaveLength(0);
    const drag = new ObstacleDragScope(moving, original, sampleRoutePath);
    const scope = drag.scope(edges, base, moved);
    expect(scope.input.map((edge) => edge.id)).toContain("ab");
    expect(scope.output.has("ab")).toBe(true);
    const local = routeEdges(scope.input, moved, {
      ...routingOptions,
      obstacleEdges: scope.output,
    });
    const full = routeEdges(edges, moved, routingOptions);
    expect(routeMode(local.edges.get("ab")!)).toBe("avoid");
    expect(sameRouteGeometry(local.edges.get("ab")!, full.edges.get("ab")!)).toBe(true);
  });

  it("障碍离开后仍保留本次受影响边，按住鼠标也能恢复直连", () => {
    const original = boxesFor(250),
      blocked = boxesFor(0),
      movedAway = boxesFor(350);
    const drag = new ObstacleDragScope(new Set(["c"]), original, sampleRoutePath);
    const base = routeEdges(edges, original, routingOptions);
    const firstScope = drag.scope(edges, base, blocked);
    const avoided = mergeLiveRouting(
      base,
      routeEdges(firstScope.input, blocked, {
        ...routingOptions,
        obstacleEdges: firstScope.output,
      }),
      firstScope,
    );
    expect(routeMode(avoided.edges.get("ab")!)).toBe("avoid");
    const nextScope = drag.scope(edges, avoided, movedAway);
    expect(nextScope.output.has("ab")).toBe(true);
    const restored = mergeLiveRouting(
      avoided,
      routeEdges(nextScope.input, movedAway, {
        ...routingOptions,
        obstacleEdges: nextScope.output,
      }),
      nextScope,
    );
    expect(routeMode(restored.edges.get("ab")!)).toBe("direct");
  });

  it("开始拖动时已经遮挡线路的孤立节点，移开后也重算原避障边", () => {
    const original = boxesFor(0),
      moved = boxesFor(250);
    const base = routeEdges(edges, original, routingOptions);
    const drag = new ObstacleDragScope(new Set(["c"]), original, sampleRoutePath);
    const scope = drag.scope(edges, base, moved);
    expect(scope.output.has("ab")).toBe(true);
    const live = routeEdges(scope.input, moved, {
      ...routingOptions,
      obstacleEdges: scope.output,
    });
    expect(routeMode(live.edges.get("ab")!)).toBe("direct");
  });

  it("远处无关关系不进入局部避障集，同一路由的采样和scope被复用", () => {
    const allEdges = [
      ...edges,
      { id: "xy", source: "x", target: "y", relation: "supports" },
    ];
    const original = boxesFor(250);
    original.set("x", { x: 2200, y: 1500, width: 190, height: 90 });
    original.set("y", { x: 3000, y: 1500, width: 190, height: 90 });
    const moved = new Map(original);
    moved.set("c", { ...moved.get("c")!, y: 0 });
    const sample = vi.fn(sampleRoutePath),
      drag = new ObstacleDragScope(new Set(["c"]), original, sample);
    const base = routeEdges(allEdges, original, routingOptions);
    const scope = drag.scope(allEdges, base, moved);
    expect(scope.output.has("ab")).toBe(true);
    expect(scope.output.has("xy")).toBe(false);
    expect(scope.input.some((edge) => edge.id === "xy")).toBe(false);
    expect(sample).toHaveBeenCalledTimes(2);
    expect(drag.scope(allEdges, base, moved)).toBe(scope);
    expect(sample).toHaveBeenCalledTimes(2);
  });

  it("raw不叠加等待，按住暂停150ms后由现有显示控制器开始转换", () => {
    const original = boxesFor(250),
      moved = boxesFor(0);
    const base = routeEdges(edges, original, routingOptions);
    const drag = new ObstacleDragScope(new Set(["c"]), original, sampleRoutePath);
    const motion = new RouteMotionController((route) => sampleRoutePath(route));
    const options = {
      dragging: true,
      reducedMotion: false,
      delayedMotion: true,
      style: "bezier",
      curvature: 0.5,
    };
    motion.update(base, edges, original, { ...options, now: 0 });
    const scope = drag.scope(edges, base, moved);
    const raw = mergeLiveRouting(
      base,
      routeEdges(scope.input, moved, {
        ...routingOptions,
        obstacleEdges: scope.output,
      }),
      scope,
    );
    expect(routeMode(raw.edges.get("ab")!)).toBe("avoid");
    expect(
      routeMode(
        motion.update(raw, edges, moved, { ...options, now: 10 }).edges.get("ab")!,
      ),
    ).toBe("direct");
    expect(
      routeMode(
        motion.update(raw, edges, moved, { ...options, now: 159 }).edges.get("ab")!,
      ),
    ).toBe("direct");
    expect(
      routeMode(
        motion.update(raw, edges, moved, { ...options, now: 160 }).edges.get("ab")!,
      ),
    ).toBe("avoid");
    const immediate = new RouteMotionController((route) => sampleRoutePath(route));
    expect(
      immediate.update(raw, edges, moved, { ...options, delayedMotion: false, now: 10 }),
    ).toBe(raw);
  });
});
