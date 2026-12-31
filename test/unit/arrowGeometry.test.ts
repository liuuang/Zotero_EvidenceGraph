import { describe, it, expect } from "vitest";
import {
  arrowTriangle,
  endDirection,
  insetSegment,
} from "../../src/domain/arrowGeometry";

describe("shared SVG and GPU arrow geometry", () => {
  it("places the tip at the endpoint and follows all eight directions", () => {
    for (const [x, y] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      const points = [
        { x: 0, y: 0 },
        { x: x! * 100, y: y! * 100 },
      ];
      const direction = endDirection(points);
      const triangle = arrowTriangle(points[1]!, direction, 7);
      expect(triangle[0]).toEqual(points[1]);
      const base = {
        x: (triangle[1]!.x + triangle[2]!.x) / 2,
        y: (triangle[1]!.y + triangle[2]!.y) / 2,
      };
      expect(endDirection([base, triangle[0]!]).x).toBeCloseTo(direction.x);
      expect(endDirection([base, triangle[0]!]).y).toBeCloseTo(direction.y);
      expect(Math.hypot(base.x - triangle[0]!.x, base.y - triangle[0]!.y)).toBeCloseTo(7);
    }
  });
  it("uses the final tangent of a curve, ignoring repeated endpoint samples", () => {
    expect(
      endDirection([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 80, y: 30 },
        { x: 80, y: 30 },
      ]),
    ).toEqual({ x: -2 / Math.sqrt(13), y: 3 / Math.sqrt(13) });
    expect(
      endDirection([
        { x: 1, y: 1 },
        { x: 1, y: 1 },
      ]),
    ).toEqual({ x: 0, y: 0 });
    expect(endDirection([])).toEqual({ x: 0, y: 0 });
  });
  it("clips both ends by the visible radius and handles short and zero-length lines", () => {
    const [a, b] = insetSegment({ x: 0, y: 0 }, { x: 30, y: 40 }, 8);
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(8);
    expect(Math.hypot(b.x - 30, b.y - 40)).toBeCloseTo(8);
    expect(insetSegment({ x: 0, y: 0 }, { x: 3, y: 0 }, 8)).toEqual([
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ]);
    expect(insetSegment({ x: 2, y: 3 }, { x: 2, y: 3 }, 8)).toEqual([
      { x: 2, y: 3 },
      { x: 2, y: 3 },
    ]);
  });
});
