import {
  DEFAULT_SETTINGS,
  parseSettings,
  parseSettingsStrict,
} from "../../src/domain/settings";
import { expect, it } from "vitest";
import { NodeSpatialIndex, routeEdges, sampleRoutePath, segmentHitsBox, type NodeBox, type Point } from "../../src/domain/edgeRouting";

it("空间索引碰撞与全量扫描一致，覆盖负坐标、跨网格和相切边界", () => {
  const boxes = new Map<string, NodeBox>([
    ["negative", { x: -480, y: -245, width: 260, height: 100 }],
    ["wide", { x: -40, y: 0, width: 900, height: 150 }],
    ["boundary", { x: 240, y: 240, width: 190, height: 90 }],
  ]);
  const spatial = new NodeSpatialIndex(boxes);
  const segments: [Point, Point][] = [
    [{ x: -600, y: -245 }, { x: -100, y: -245 }],
    [{ x: 240, y: 200 }, { x: 240, y: 400 }],
    [{ x: -100, y: 149 }, { x: 900, y: 149 }],
    [{ x: -100, y: 151 }, { x: 900, y: 151 }],
    [{ x: 430, y: 330 }, { x: 430, y: 330 }],
  ];
  let seed = 7919;
  const coordinate = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.round((seed / 4294967296) * 2000 - 800);
  };
  for (let i = 0; i < 500; i++) {
    segments.push([
      { x: coordinate(), y: coordinate() },
      { x: coordinate(), y: coordinate() },
    ]);
  }
  for (const [start, end] of segments) {
    expect(spatial.intersectsSegment(start, end)).toBe(
      [...boxes.values()].some(box => segmentHitsBox(start, end, box)),
    );
  }
});

for (const vertical of [false, true]) {
  it(`${vertical ? "上下" : "左右"}长线保持连接面并避开中间两层节点`, () => {
    const box = (main: number, cross: number): NodeBox =>
      vertical
        ? { x: cross, y: main, width: 190, height: 90 }
        : { x: main, y: cross, width: 190, height: 90 };
    const boxes = new Map([
      ["a", box(0, 0)],
      ["b", box(900, 0)],
      ["c", box(300, 0)],
      ["d", box(600, 0)],
    ]);
    const route = routeEdges(
      [{ id: "e", source: "a", target: "b", relation: "supports" }],
      boxes,
    ).edges.get("e")!;
    expect(route.sourceSide).toBe(vertical ? "bottom" : "right");
    expect(route.targetSide).toBe(vertical ? "top" : "left");
    expect(route.waypoints).toBeDefined();
    expect(route.smoothPath).toContain(" Q ");
    for (const id of ["c", "d"])
      expect(
        route.smoothSamples!.some(
          (p, i) =>
            i > 0 && segmentHitsBox(route.smoothSamples![i - 1]!, p, boxes.get(id)!),
        ),
      ).toBe(false);
  });
}
it("没有障碍时保留原曲线", () => {
  const route = routeEdges(
    [{ id: "e", source: "a", target: "b", relation: "supports" }],
    new Map([
      ["a", { x: 0, y: 0, width: 190, height: 90 }],
      ["b", { x: 400, y: 0, width: 190, height: 90 }],
    ]),
  ).edges.get("e")!;
  expect(route.waypoints).toBeUndefined();
});

it("按实际绕行曲线检测弧线外侧的障碍", () => {
  const boxes = new Map<string, NodeBox>([
    ["a", { x: 0, y: 400, width: 100, height: 60 }],
    ["b", { x: 0, y: 0, width: 100, height: 60 }],
    ["middle", { x: 40, y: 200, width: 60, height: 60 }],
    ["outer", { x: -33, y: 200, width: 17, height: 60 }],
  ]);
  const route = routeEdges([{ id: "e", source: "a", target: "b", relation: "supports" }], boxes)
    .edges.get("e")!;
  expect(route.sourceSide).toBe("left");
  expect(route.waypoints).toBeDefined();
  const points = sampleRoutePath(route);
  for (const id of ["middle", "outer"]) {
    expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, boxes.get(id)!))).toBe(false);
  }
});

it("节点相邻时缩短引出段，仍能从原接点进入避障路径", () => {
  const boxes = new Map<string, NodeBox>([
    ["a", { x: 0, y: 0, width: 100, height: 60 }],
    ["b", { x: 400, y: 0, width: 100, height: 60 }],
    ["block", { x: 122, y: 0, width: 100, height: 60 }],
  ]);
  const route = routeEdges([{ id: "e", source: "a", target: "b", relation: "supports" }], boxes, {
    previousRoutes: new Map(),
  }).edges.get("e")!;
  expect(route.sourceSide).toBe("right");
  expect(route.waypoints?.[1]?.x).toBe(111);
  const points = sampleRoutePath(route);
  expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, boxes.get("block")!))).toBe(false);
});

for (const reverse of [false, true]) {
  it(`${reverse ? "末" : "首"}端仅离其他节点3px时局部缩间隙，安全绕开后续节点`, () => {
    const boxes = new Map<string, NodeBox>([
      ["026", { x: 330, y: 450, width: 190, height: 50 }],
      ["005", { x: 990, y: -225, width: 190, height: 50 }],
      ["016", { x: 441.19319363268085, y: 396.49555516225615, width: 190, height: 68 }],
      ["010", { x: 660, y: 300, width: 190, height: 50 }],
      ["027", { x: 660, y: 150, width: 190, height: 50 }],
      ["orientation", { x: 330, y: 700, width: 190, height: 50 }],
    ]);
    if (reverse) {
      for (const box of boxes.values()) box.x = -box.x - box.width;
    }
    const edges = [
      { id: "main", source: reverse ? "005" : "026", target: reverse ? "026" : "005", relation: "supports" },
      { id: "other", source: reverse ? "027" : "026", target: reverse ? "026" : "027", relation: "derives" },
    ];
    for (const usePrevious of [false, true]) {
      const options = usePrevious ? { previousRoutes: new Map() } : {};
      const initial = routeEdges(edges, boxes, options).edges;
      const route = initial.get("main")!;
      expect(reverse ? route.targetY : route.sourceY).toBe(467.5);
      expect(reverse ? route.targetSide : route.sourceSide).toBe(reverse ? "left" : "right");
      expect(route.waypoints).toBeDefined();
      const retained = routeEdges(edges, boxes, { previousRoutes: initial }).edges.get("main")!;
      for (const current of [route, retained]) {
        const points = sampleRoutePath(current);
        for (const id of ["016", "010", "027"]) {
          expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, boxes.get(id)!)), id).toBe(false);
        }
        for (const id of ["010", "027"]) {
          const box = boxes.get(id)!;
          const grown = { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 };
          expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, grown)), `${id}正常间隙`).toBe(false);
        }
        const first = current.waypoints![0]!, second = current.waypoints![1]!;
        const last = current.waypoints!.at(-1)!, beforeLast = current.waypoints!.at(-2)!;
        expect(second.x - first.x).toBeGreaterThan(0);
        expect(beforeLast.x - last.x).toBeLessThan(0);
      }
    }
    if (!reverse) {
      boxes.get("016")!.y += 4;
      expect(routeEdges(edges, boxes, { previousRoutes: new Map() }).edges.get("main")!.waypoints)
        .toBeUndefined();
    }
  });
}

it("共用主干在自身膨胀区内时，从合法分叉点侧向找路并保持实体净空", () => {
  const boxes = new Map<string, NodeBox>([
    ["a", { x: 0, y: 0, width: 190, height: 68 }],
    ["b", { x: 0, y: 130, width: 190, height: 80 }],
    ["c", { x: 0, y: 290, width: 190, height: 80 }],
    ["action", { x: 205, y: -10, width: 190, height: 90 }],
    ["idea", { x: 440, y: -20, width: 190, height: 90 }],
  ]);
  const pairs = [["a", "action"], ["a", "idea"], ["b", "action"], ["b", "idea"], ["c", "idea"]];
  const edges = pairs.map(([source, target]) => ({
    id: `${source}-${target}`, source: source!, target: target!, relation: "cites",
  }));
  for (const usePrevious of [false, true]) {
    const initial = routeEdges(edges, boxes, {
      bundle: true,
      ...(usePrevious ? { previousRoutes: new Map() } : {}),
    }).edges;
    const route = initial.get("a-idea")!;
    expect(route.sourceJunction).toEqual({ x: 196, y: 34 });
    const retained = routeEdges(edges, boxes, { bundle: true, previousRoutes: initial }).edges.get("a-idea")!;
    for (const current of [route, retained]) {
      expect(current.waypoints).toBeDefined();
      const points = sampleRoutePath(current);
      for (const id of ["b", "c", "action"]) {
        expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, boxes.get(id)!)), id).toBe(false);
      }
      expect(current.sourceJunction!.x).toBeGreaterThan(current.sourceX);
      expect(current.targetJunction!.x).toBeLessThan(current.targetX);
    }
  }
});

for (const reverse of [false, true]) {
  it(`无主干${reverse ? "末" : "首"}端17px窄口只缩自身引出点膨胀余量`, () => {
    const boxes = new Map<string, NodeBox>([
      ["paper", { x: -424.37, y: 0, width: 190, height: 68 }],
      ["action", { x: -217.36, y: -10, width: 190, height: 90 }],
      ["idea", { x: 440, y: 0, width: 190, height: 90 }],
      ["row-a", { x: -424.37, y: 300, width: 190, height: 68 }],
      ["row-b", { x: -424.37, y: 600, width: 190, height: 68 }],
    ]);
    if (reverse) {
      for (const box of boxes.values()) box.x = -box.x - box.width;
    }
    const edges = [{ id: "e", source: reverse ? "idea" : "paper", target: reverse ? "paper" : "idea", relation: "cites" }];
    for (const usePrevious of [false, true]) {
      const initial = routeEdges(edges, boxes, usePrevious ? { previousRoutes: new Map() } : {}).edges;
      const route = initial.get("e")!;
      expect(route.sourceJunction).toBeUndefined();
      expect(route.targetJunction).toBeUndefined();
      const retained = routeEdges(edges, boxes, { previousRoutes: initial }).edges.get("e")!;
      for (const current of [route, retained]) {
        expect(current.waypoints).toBeDefined();
        const points = sampleRoutePath(current);
        expect(points.some((point, i) => i > 0 && segmentHitsBox(points[i - 1]!, point, boxes.get("action")!))).toBe(false);
        const first = current.waypoints![0]!, second = current.waypoints![1]!;
        const last = current.waypoints!.at(-1)!, beforeLast = current.waypoints!.at(-2)!;
        expect(second.x).toBeGreaterThan(first.x);
        expect(beforeLast.x).toBeLessThan(last.x);
      }
    }
  });
}

it("连续拖动复用节点 Map 时按最新障碍坐标重建索引", () => {
  const edges = [{ id: "e", source: "a", target: "b", relation: "supports" }];
  const boxes = new Map([
    ["a", { x: 0, y: 0, width: 190, height: 90 }],
    ["b", { x: 900, y: 0, width: 190, height: 90 }],
    ["obstacle", { x: 400, y: 0, width: 190, height: 90 }],
  ]);
  const initial = routeEdges(edges, boxes).edges.get("e")!;
  expect(initial.waypoints).toBeDefined();
  boxes.get("obstacle")!.y = -40;
  const moved = routeEdges(edges, boxes).edges.get("e")!;
  const fresh = new Map([...boxes].map(([id, box]) => [id, { ...box }]));
  expect(moved).toEqual(routeEdges(edges, fresh).edges.get("e"));
  expect(moved.waypoints).not.toEqual(initial.waypoints);
});

it("关闭避障后直接连接，不生成绕行路径", () => {
  const edges = [{ id: "e", source: "a", target: "b", relation: "supports" }];
  const boxes = new Map([
    ["a", { x: 0, y: 0, width: 190, height: 90 }],
    ["b", { x: 900, y: 0, width: 190, height: 90 }],
    ["c", { x: 400, y: 0, width: 190, height: 90 }],
  ]);
  const route = routeEdges(edges, boxes, { avoidObstacles: false }).edges.get("e")!;
  expect(route.waypoints).toBeUndefined();
  expect(route.bulge).toBeUndefined();
});

it("避障设置兼容旧配置并支持导入导出", () => {
  expect(parseSettings("{}").canvas.avoidNodes).toBe(true);
  expect(parseSettings('{"canvas":{"avoidNodes":"no"}}').canvas.avoidNodes).toBe(true);
  const next = {
    ...DEFAULT_SETTINGS,
    canvas: { ...DEFAULT_SETTINGS.canvas, avoidNodes: false },
  };
  const parsed = parseSettingsStrict(JSON.stringify(next));
  expect(parsed.ok).toBe(true);
  if (parsed.ok) expect(parsed.settings.canvas.avoidNodes).toBe(false);
});
