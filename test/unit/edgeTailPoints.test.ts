import { afterEach, describe, expect, it, vi } from "vitest";
import { arrowTriangle, endDirection } from "../../src/domain/arrowGeometry";
import type { EdgeRoute, Point } from "../../src/domain/edgeRouting";
import {
  edgePathPoints,
  edgeTailPoints,
  sampleEdgeRoute,
  sampleEdgeTail,
} from "../../src/ui/edgeGeometry";
import type { PresentedRoute } from "../../src/ui/routeMotion";

function nativePath(pointAt: (distance: number) => Point, length = 100) {
  const getPointAtLength = vi.fn(pointAt);
  const createElementNS = vi.fn(() => ({
    setAttribute: vi.fn(),
    getTotalLength: () => length,
    getPointAtLength,
  }));
  vi.stubGlobal("document", { createElementNS });
  return { createElementNS, getPointAtLength };
}

const route = (): EdgeRoute => ({
  sourceX: 0,
  sourceY: 0,
  targetX: 60,
  targetY: 80,
  sourceSide: "right",
  targetSide: "left",
  label: "own",
});

afterEach(() => vi.unstubAllGlobals());

describe("共享箭头末端采样", () => {
  it("其余线型仍复用实际SVG的原生均匀采样", () => {
    const { getPointAtLength } = nativePath((d) => ({ x: d, y: d }));
    const value = { ...route(), sourceX: 138, targetX: 198 };
    const points = sampleEdgeRoute(value, "straight", 0.25);
    expect(points).toHaveLength(33);
    expect(getPointAtLength).toHaveBeenCalledTimes(33);
    expect(sampleEdgeRoute(value, "straight", 0.25)).toBe(points);
  });
  it("稳态只进行两次原生取样，与既有49点的最后两点精确一致", () => {
    const { getPointAtLength } = nativePath((d) => ({ x: d * 0.6, y: d * 0.8 }));
    const value = route();
    const tail = edgeTailPoints(value, "bezier", 0.25);
    expect(getPointAtLength.mock.calls).toEqual([[99.99], [100]]);
    expect(tail).toHaveLength(2);
    const full = edgePathPoints(value, "bezier", 0.25);
    expect(full).toHaveLength(49);
    expect(tail).toEqual(full.slice(-2));
  });

  it("按route、线型和曲率缓存，SVG与GPU复用相同尾端和箭头方向", () => {
    const { getPointAtLength } = nativePath((d) => ({ x: d * 0.6, y: d * 0.8 }));
    const value = route();
    const svg = edgeTailPoints(value, "bezier", 0.25);
    const gpu = edgeTailPoints(value, "bezier", 0.25);
    expect(gpu).toBe(svg);
    expect(getPointAtLength).toHaveBeenCalledTimes(2);
    expect(arrowTriangle(svg.at(-1)!, endDirection(svg), 7)).toEqual(
      arrowTriangle(gpu.at(-1)!, endDirection(gpu), 7),
    );
    edgeTailPoints(value, "straight", 0.25);
    edgeTailPoints(value, "bezier", 0.5);
    edgeTailPoints(route(), "bezier", 0.25);
    expect(getPointAtLength).toHaveBeenCalledTimes(8);
  });

  it.each([
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ])("方向(%s,%s)与原49点采样的末端方向一致", (x, y) => {
    nativePath((d) => ({ x: d * x!, y: d * y! }));
    const value = route();
    const tail = edgeTailPoints(value, "bezier", 0.25);
    const full = edgePathPoints(value, "bezier", 0.25);
    expect(endDirection(tail)).toEqual(endDirection(full));
  });

  it("原生末端点重合时复用完整采样，继续向前寻找有效方向", () => {
    const { getPointAtLength } = nativePath((d) =>
      d > 99.9 ? { x: 100, y: 100 } : { x: d, y: 0 },
    );
    const value = route();
    const tail = edgeTailPoints(value, "bezier", 0.25);
    expect(tail).toHaveLength(49);
    expect(endDirection(tail).y).toBeGreaterThan(0.99);
    expect(edgeTailPoints(value, "bezier", 0.25)).toBe(tail);
    expect(getPointAtLength).toHaveBeenCalledTimes(51);
  });

  it("零长度路径保持有限端点及零方向", () => {
    nativePath(() => ({ x: 2, y: 3 }), 0);
    const tail = edgeTailPoints(route(), "bezier", 0.25);
    expect(tail.at(-1)).toEqual({ x: 2, y: 3 });
    expect(endDirection(tail)).toEqual({ x: 0, y: 0 });
  });

  it("presentation直接复用现有显示点，重复尾点仍沿其前段确定方向", () => {
    const { createElementNS } = nativePath(() => ({ x: 0, y: 0 }));
    const points = [
      { x: 0, y: 0 },
      { x: 3, y: 4 },
      { x: 3, y: 4 },
    ];
    const value: PresentedRoute = {
      ...route(),
      presentation: { path: "M0,0 L3,4 L3,4", points },
    };
    expect(edgeTailPoints(value, "bezier", 0.25)).toBe(points);
    expect(sampleEdgeRoute(value, "bezier", 0.25)).toBe(points);
    expect(endDirection(points)).toEqual({ x: 0.6, y: 0.8 });
    expect(createElementNS).not.toHaveBeenCalled();
  });

  it("布局动画路径按path缓存尾端，退化时保留原均匀采样回退", () => {
    const { getPointAtLength } = nativePath((d) => ({ x: d, y: d }));
    const path = "M 13,17 L 113,117";
    const tail = sampleEdgeTail(path);
    expect(sampleEdgeTail(path)).toBe(tail);
    expect(tail).toHaveLength(2);
    expect(getPointAtLength).toHaveBeenCalledTimes(2);
    nativePath(() => ({ x: 4, y: 5 }), 0);
    const degenerate = sampleEdgeTail("M4,5 L4,5");
    expect(degenerate).toHaveLength(33);
    expect(endDirection(degenerate)).toEqual({ x: 0, y: 0 });
  });
});
