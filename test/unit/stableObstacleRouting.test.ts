import { describe, expect, it, vi } from "vitest";
import {
  meaningfulObstacleImprovement,
  obstaclePathCost,
  routeEdges,
  segmentHitsBox,
  type EdgeRoute,
  type NodeBox,
  type Point,
  type RouteInput,
  type RouteOptions,
} from "../../src/domain/edgeRouting";

const edges: RouteInput[] = [
  { id: "ab", source: "a", target: "b", relation: "supports" },
];
const options = { bundle: true, avoidObstacles: true, skipLabels: true };

function boxesFor(y = 0): Map<string, NodeBox> {
  return new Map([
    ["a", { x: 0, y: 0, width: 190, height: 90 }],
    ["b", { x: 900, y: 0, width: 190, height: 90 }],
    ["c", { x: 400, y, width: 190, height: 90 }],
    ...Array.from({ length: 5 }, (_, i): [string, NodeBox] => [
      `row-${i}`,
      { x: 0, y: (i + 1) * 250, width: 190, height: 90 },
    ]),
  ]);
}

function run(
  boxes: Map<string, NodeBox>,
  previousRoutes?: ReadonlyMap<string, EdgeRoute>,
  extra: RouteOptions = {},
) {
  return routeEdges(edges, boxes, { ...options, previousRoutes, ...extra }).edges.get(
    "ab",
  )!;
}

const prior = (route: EdgeRoute) => new Map([["ab", route]]);
const longestSegmentMidpoint = (points: Point[]) => {
  let longest = 0,
    midpoint = points[0]!;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= longest) continue;
    longest = length;
    midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  return midpoint;
};

function expectClear(route: EdgeRoute, boxes: Map<string, NodeBox>) {
  expect(route.waypoints).toBeDefined();
  for (const [id, box] of boxes) {
    if (id === "a" || id === "b") continue;
    for (const points of [route.waypoints!, route.smoothSamples!]) {
      expect(
        points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, box)),
        id,
      ).toBe(false);
    }
  }
}

function expectOrthogonalWithoutReversal(points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    expect(a.x === b.x || a.y === b.y).toBe(true);
    if (i < 2) continue;
    const previous = points[i - 2]!;
    const ax = a.x - previous.x,
      ay = a.y - previous.y;
    const bx = b.x - a.x,
      by = b.y - a.y;
    if (ax * by - ay * bx === 0) expect(ax * bx + ay * by).toBeGreaterThanOrEqual(0);
  }
}

describe("稳定避障走廊", () => {
  it("无previousRoutes保持原输出，启用内存策略才生成revision和搜索诊断", () => {
    const legacy = run(boxesFor());
    expect(legacy.obstacleRevision).toBeUndefined();
    const searches = vi.fn(),
      initial = run(boxesFor(), new Map(), { onObstacleSearch: searches });
    expect(initial.obstacleRevision).toBe(1);
    expect(searches).toHaveBeenCalledExactlyOnceWith("ab");
    expectClear(initial, boxesFor());
    expect({ x: initial.labelX, y: initial.labelY }).toEqual(
      longestSegmentMidpoint(initial.waypoints!),
    );
  });

  it("障碍微调会改变旧版网格最短路，但有效旧走廊零搜索并保留实际曲线", () => {
    let previous = run(boxesFor(), new Map());
    const original = previous,
      searches = vi.fn(),
      nativeSamples = vi.fn();
    for (const y of [0.25, 0.5, 1, 1.5, 2]) {
      const boxes = boxesFor(y),
        legacy = run(boxes);
      expect(legacy.waypoints).not.toEqual(original.waypoints);
      const current = run(boxes, prior(previous), {
        onObstacleSearch: searches,
        samplePath: nativeSamples,
      });
      expect(current.waypoints).toBe(original.waypoints);
      expect(current.smoothPath).toBe(original.smoothPath);
      expect(current.smoothSamples).toBe(original.smoothSamples);
      expect(current.obstacleRevision).toBe(original.obstacleRevision);
      expectClear(current, boxes);
      previous = current;
    }
    expect(searches).not.toHaveBeenCalled();
    expect(nativeSamples).not.toHaveBeenCalled();
  });

  it("旧走廊真被阻断时立即搜索，重新选回旧通道也获得新revision", () => {
    const boxes = boxesFor(),
      initial = run(boxes, new Map());
    const middle = longestSegmentMidpoint(initial.waypoints!);
    boxes.set("d", { x: middle.x - 50, y: middle.y - 15, width: 100, height: 30 });
    const searches = vi.fn(),
      blocked = run(boxes, prior(initial), { onObstacleSearch: searches });
    expect(searches).toHaveBeenCalledOnce();
    expect(blocked.obstacleRevision).toBe(initial.obstacleRevision! + 1);
    expect(blocked.waypoints).not.toEqual(initial.waypoints);
    expectClear(blocked, boxes);
    const other = longestSegmentMidpoint(blocked.waypoints!);
    boxes.set("d", { x: other.x - 50, y: other.y - 15, width: 100, height: 30 });
    const back = run(boxes, prior(blocked));
    expect(back.obstacleRevision).toBe(blocked.obstacleRevision! + 1);
    expectClear(back, boxes);
  });

  it("首次拖动阻断未编号旧路线时使用revision2，区别于沿用旧走廊的revision1", () => {
    const boxes = boxesFor(),
      legacy = run(boxes);
    expect(legacy.obstacleRevision).toBeUndefined();
    const midpoint = longestSegmentMidpoint(legacy.waypoints!);
    boxes.set("d", { x: midpoint.x - 50, y: midpoint.y - 15, width: 100, height: 30 });
    const searches = vi.fn(),
      replacement = run(boxes, prior(legacy), { onObstacleSearch: searches });
    expect(searches).toHaveBeenCalledOnce();
    expect(replacement.obstacleRevision).toBe(2);
    expectClear(replacement, boxes);
  });

  it("短暂恢复直连仍保留走廊历史，再次阻挡创建新的revision", () => {
    const legacy = run(boxesFor());
    expect(legacy.waypoints).toBeDefined();
    expect(legacy.obstacleRevision).toBeUndefined();
    const direct = run(boxesFor(250), prior(legacy));
    expect(direct.waypoints).toBeUndefined();
    expect(direct.obstacleRevision).toBe(1);
    const blocked = run(boxesFor(), prior(direct));
    expect(blocked.waypoints).toBeDefined();
    expect(blocked.obstacleRevision).toBe(2);
    const directAgain = run(boxesFor(250), prior(blocked));
    expect(directAgain.waypoints).toBeUndefined();
    expect(directAgain.obstacleRevision).toBe(2);
    expect(run(boxesFor(), prior(directAgain)).obstacleRevision).toBe(3);
  });

  it("空闲优化收益不足保持旧revision，明显收益才调用optimization诊断", () => {
    const boxes = boxesFor(),
      initial = run(boxes, new Map());
    const searches = vi.fn(),
      optimized = vi.fn();
    const small = run(boxesFor(0.5), prior(initial), {
      optimizeRoutes: true,
      onObstacleSearch: searches,
      onObstacleOptimization: optimized,
    });
    expect(small.obstacleRevision).toBe(initial.obstacleRevision);
    expect(searches).toHaveBeenCalledOnce();
    expect(optimized).not.toHaveBeenCalled();
    const long: EdgeRoute = {
      ...initial,
      obstacleRevision: 8,
      smoothPath: undefined,
      smoothSamples: undefined,
      waypoints: [
        { x: 190, y: 45 },
        { x: 206, y: 45 },
        { x: 206, y: 400 },
        { x: 884, y: 400 },
        { x: 884, y: 45 },
        { x: 900, y: 45 },
      ],
    };
    const shorter = run(boxes, prior(long), {
      optimizeRoutes: true,
      onObstacleOptimization: optimized,
    });
    expect(shorter.obstacleRevision).toBe(9);
    expect(optimized).toHaveBeenCalledExactlyOnceWith("ab");
    expect(meaningfulObstacleImprovement(long.waypoints!, shorter.waypoints!)).toBe(true);
  });

  it("重新接入连续移动的端点时core有界，当前端点使用新坐标", () => {
    let previous = run(boxesFor(), new Map());
    const maximumPoints = previous.waypoints!.length + 2,
      searches = vi.fn();
    for (let step = 1; step <= 12; step++) {
      const boxes = boxesFor();
      boxes.set("a", { ...boxes.get("a")!, x: step * 0.2, y: step * 0.3 });
      const current = run(boxes, prior(previous), { onObstacleSearch: searches });
      expect(current.sourceX).toBeCloseTo(190 + step * 0.2);
      expect(current.sourceY).toBeCloseTo(45 + step * 0.3);
      expect(current.waypoints!.length).toBeLessThanOrEqual(maximumPoints);
      expect(current.obstacleRevision).toBe(1);
      expectOrthogonalWithoutReversal(current.waypoints!);
      expectClear(current, boxes);
      previous = current;
    }
    expect(searches).not.toHaveBeenCalled();
  });

  it("末端小微拖沿旧末腿接入，不插入反向16px短连接", () => {
    let previous = run(boxesFor(), new Map());
    const searches = vi.fn();
    for (let step = 1; step <= 12; step++) {
      const boxes = boxesFor();
      boxes.set("b", { ...boxes.get("b")!, x: 900 - step * 0.15, y: step * 0.2 });
      const current = run(boxes, prior(previous), { onObstacleSearch: searches });
      expect(current.targetX).toBeCloseTo(900 - step * 0.15);
      expect(current.targetY).toBeCloseTo(45 + step * 0.2);
      expect(current.obstacleRevision).toBe(1);
      expectOrthogonalWithoutReversal(current.waypoints!);
      expectClear(current, boxes);
      previous = current;
    }
    expect(searches).not.toHaveBeenCalled();
  });

  it("新路径出入口在原走廊内安全舒展，随后小微拖不重新移动走廊", () => {
    const boxes = boxesFor();
    const initial = run(boxes, new Map());
    const points = initial.waypoints!;
    expect(points[1]!.x - points[0]!.x).toBe(64);
    expect(points[points.length - 1]!.x - points[points.length - 2]!.x).toBe(64);
    expectClear(initial, boxes);
    const searches = vi.fn();
    boxes.set("a", { ...boxes.get("a")!, x: 1, y: 1 });
    const moved = run(boxes, prior(initial), { onObstacleSearch: searches });
    expect(moved.waypoints![1]!.x).toBe(points[1]!.x);
    expect(moved.obstacleRevision).toBe(initial.obstacleRevision);
    expectOrthogonalWithoutReversal(moved.waypoints!);
    expectClear(moved, boxes);
    expect(searches).not.toHaveBeenCalled();
  });

  it("端口越过旧首腿导致接入不安全时重新搜索，不保留穿入源节点的折返", () => {
    const initial = run(boxesFor(), new Map()),
      boxes = boxesFor(),
      searches = vi.fn();
    boxes.set("a", { ...boxes.get("a")!, x: 80 });
    const current = run(boxes, prior(initial), { onObstacleSearch: searches });
    expect(searches).toHaveBeenCalledOnce();
    expect(current.obstacleRevision).toBe(2);
    expectOrthogonalWithoutReversal(current.waypoints!);
    expectClear(current, boxes);
    const source = boxes.get("a")!;
    expect(
      current.waypoints!.some(
        (point, i) => i > 1 && segmentHitsBox(current.waypoints![i - 1]!, point, source),
      ),
    ).toBe(false);
  });

  it("出入口紧邻其他节点时保留安全短腿，舒展不侵入8px间隙", () => {
    const boxes = boxesFor();
    boxes.set("near-source", { x: 230, y: 0, width: 30, height: 90 });
    const route = run(boxes, new Map());
    const points = route.waypoints!;
    expect(points[1]!.x - points[0]!.x).toBe(16);
    expectOrthogonalWithoutReversal(points);
    expectClear(route, boxes);
  });

  it("共享主干采用当前分配点，保留走廊的第一点接入新主干端部", () => {
    const sharedEdges = [
      ...edges,
      { id: "ad", source: "a", target: "d", relation: "supports" },
    ];
    const boxes = boxesFor();
    boxes.set("d", { x: 900, y: 300, width: 190, height: 90 });
    const initial = routeEdges(sharedEdges, boxes, {
      ...options,
      previousRoutes: new Map(),
    });
    expect(initial.edges.get("ab")!.waypoints).toBeDefined();
    boxes.set("a", { ...boxes.get("a")!, x: 1, y: 0.5 });
    const searches = vi.fn();
    const current = routeEdges(sharedEdges, boxes, {
      ...options,
      previousRoutes: initial.edges,
      onObstacleSearch: searches,
    });
    const ports = routeEdges(sharedEdges, boxes, { ...options, avoidObstacles: false });
    const main = current.edges.get("ab")!;
    expect(main.sourceJunction).toEqual(ports.edges.get("ab")!.sourceJunction);
    expect(main.waypoints![0]).toEqual(main.sourceJunction);
    expect(main.sourceJunction).toEqual(current.edges.get("ad")!.sourceJunction);
    expect(main.sourceBundle).toEqual(expect.arrayContaining(["ab", "ad"]));
    expect(main.obstacleRevision).toBe(initial.edges.get("ab")!.obstacleRevision);
    expectClear(main, boxes);
  });

  it("旧折线通行但旧平滑曲线碰撞时重建曲线，同一走廊不增加revision", () => {
    const boxes = boxesFor(),
      initial = run(boxes, new Map());
    const unsafe: EdgeRoute = {
      ...initial,
      smoothPath: "M 190,45 L 900,45",
      smoothSamples: [
        { x: 190, y: 45 },
        { x: 900, y: 45 },
      ],
    };
    const searches = vi.fn(),
      repaired = run(boxes, prior(unsafe), { onObstacleSearch: searches });
    expect(repaired.smoothPath).not.toBe(unsafe.smoothPath);
    expect(repaired.obstacleRevision).toBe(initial.obstacleRevision);
    expect(searches).not.toHaveBeenCalled();
    expectClear(repaired, boxes);
  });

  it("内部路线切进源节点时重新求解，障碍移开后继续恢复普通连线", () => {
    const boxes = boxesFor(),
      initial = run(boxes, new Map());
    const unsafe: EdgeRoute = {
      ...initial,
      waypoints: [
        { x: 190, y: 45 },
        { x: 206, y: 45 },
        { x: 100, y: 20 },
        ...initial.waypoints!.slice(2),
      ],
    };
    const searches = vi.fn(),
      repaired = run(boxes, prior(unsafe), { onObstacleSearch: searches });
    expect(searches).toHaveBeenCalledOnce();
    expect(repaired.obstacleRevision).toBe(2);
    const clear = run(boxesFor(250), prior(repaired));
    expect(clear.waypoints).toBeUndefined();
  });

  it("评分使用Manhattan长度与24px转弯罚分，阈值为24px或旧成本15%", () => {
    expect(
      obstaclePathCost([
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ]),
    ).toBe(7);
    expect(
      obstaclePathCost([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ]),
    ).toBe(224);
    expect(
      meaningfulObstacleImprovement(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        [
          { x: 0, y: 0 },
          { x: 77, y: 0 },
        ],
      ),
    ).toBe(false);
    expect(
      meaningfulObstacleImprovement(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        [
          { x: 0, y: 0 },
          { x: 76, y: 0 },
        ],
      ),
    ).toBe(true);
    expect(
      meaningfulObstacleImprovement(
        [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
        ],
        [
          { x: 0, y: 0 },
          { x: 851, y: 0 },
        ],
      ),
    ).toBe(false);
  });
});
