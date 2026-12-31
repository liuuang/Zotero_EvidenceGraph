import { getSmoothStepPath, getStraightPath, type Position } from "@xyflow/react";
import {
  bezierAt,
  bezierControls,
  sampleRoutePath,
  type EdgeRoute,
  type Point,
  type Side,
} from "../domain/edgeRouting";
import type { PresentedRoute } from "./routeMotion";

/** 画线与标签取样共用同一条路径，包含两端主干、曲线与避障。 */
export function edgeGeometry(
  route: EdgeRoute,
  style: string,
  curvature: number,
): { path: string; x: number; y: number } {
  const presentation = (route as PresentedRoute).presentation;
  if (presentation) {
    const middle = presentation.points[Math.floor(presentation.points.length / 2)]!;
    return {
      path: presentation.path,
      x: route.labelX ?? middle.x,
      y: route.labelY ?? middle.y,
    };
  }
  const start = { x: route.sourceX, y: route.sourceY };
  const end = { x: route.targetX, y: route.targetY };
  const from = route.sourceJunction ?? start;
  const to = route.targetJunction ?? end;
  const geometry = {
    sourceX: from.x,
    sourceY: from.y,
    targetX: to.x,
    targetY: to.y,
    sourcePosition: route.sourceSide as Position,
    targetPosition: route.targetSide as Position,
  };
  let branch: string;
  let middle: Point;
  if (route.waypoints) {
    branch =
      (style === "straight" ? undefined : route.smoothPath) ??
      route.waypoints.map((p, i) => `${i ? "L" : "M"} ${p.x},${p.y}`).join(" ");
    middle = from;
  } else if (route.bulge !== undefined) {
    const [path, x, y] = detourGeometry(from, to, route.sourceSide, route.bulge, style);
    branch = path;
    middle = { x, y };
  } else if (style === "step" || style === "straight") {
    const [path, x, y] =
      style === "step" ? getSmoothStepPath(geometry) : getStraightPath(geometry);
    branch = path;
    middle = { x, y };
  } else {
    const [c1, c2] = bezierControls(
      from,
      route.sourceSide,
      to,
      route.targetSide,
      curvature,
    );
    branch = `M ${from.x},${from.y} C ${c1.x},${c1.y} ${c2.x},${c2.y} ${to.x},${to.y}`;
    middle = bezierAt(from, c1, c2, to, 0.5);
  }
  const path =
    (route.sourceJunction ? `M ${start.x},${start.y} L ${from.x},${from.y} ` : "") +
    (route.sourceJunction ? branch.replace(/^M\s*[-\d.e]+[,\s][-\d.e]+/i, "") : branch) +
    (route.targetJunction ? ` L ${end.x},${end.y}` : "");
  return { path, ...middle };
}

/** 同侧绕行仍沿用原来的曲线控制点，不改变连线形状。 */
function detourGeometry(
  from: Point,
  to: Point,
  side: Side,
  bulge: number,
  style: string,
): [string, number, number] {
  const horizontal = side === "left" || side === "right";
  const outward = side === "right" || side === "bottom" ? 1 : -1;
  const reach = horizontal
    ? outward > 0
      ? Math.max(bulge, from.x + 20, to.x + 20)
      : Math.min(bulge, from.x - 20, to.x - 20)
    : outward > 0
      ? Math.max(bulge, from.y + 20, to.y + 20)
      : Math.min(bulge, from.y - 20, to.y - 20);
  if (horizontal) {
    const y = (from.y + to.y) / 2;
    if (style !== "bezier")
      return [
        `M ${from.x},${from.y} L ${reach},${from.y} L ${reach},${to.y} L ${to.x},${to.y}`,
        reach,
        y,
      ];
    const k = (8 * reach - from.x - to.x) / 6;
    return [
      `M ${from.x},${from.y} C ${k},${from.y} ${k},${to.y} ${to.x},${to.y}`,
      reach,
      y,
    ];
  }
  const x = (from.x + to.x) / 2;
  if (style !== "bezier")
    return [
      `M ${from.x},${from.y} L ${from.x},${reach} L ${to.x},${reach} L ${to.x},${to.y}`,
      x,
      reach,
    ];
  const k = (8 * reach - from.y - to.y) / 6;
  return [
    `M ${from.x},${from.y} C ${from.x},${k} ${to.x},${k} ${to.x},${to.y}`,
    x,
    reach,
  ];
}

const samplesByPath = new Map<string, Point[]>();

/** 浏览器按实际 SVG 弧长取样；未改变形状的线复用采样，避免切换选中状态时重复计算。 */
export function sampleEdgePath(path: string): Point[] {
  const cached = samplesByPath.get(path);
  if (cached) return cached;
  const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
  element.setAttribute("d", path);
  const length = element.getTotalLength();
  const count = Math.max(32, Math.min(160, Math.ceil(length / 12) * 2));
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const point = element.getPointAtLength((length * i) / count);
    return { x: point.x, y: point.y };
  });
  if (samplesByPath.size >= 512) samplesByPath.delete(samplesByPath.keys().next().value!);
  samplesByPath.set(path, points);
  return points;
}

const edgeSamples = new WeakMap<EdgeRoute, Map<string, { x: number; y: number }[]>>();
const routeSamples = new WeakMap<EdgeRoute, Map<number, Point[]>>();

/** 默认曲线用纯计算点供标签和形变采样，绘制路径与箭头仍沿各自现有算法。 */
export function sampleEdgeRoute(
  route: EdgeRoute,
  style: string,
  curvature: number,
): Point[] {
  const presentation = (route as PresentedRoute).presentation;
  if (presentation) return presentation.points;
  if (style !== "bezier")
    return sampleEdgePath(edgeGeometry(route, style, curvature).path);
  let cache = routeSamples.get(route);
  if (!cache) {
    cache = new Map();
    routeSamples.set(route, cache);
  }
  const cached = cache.get(curvature);
  if (cached) return cached;
  const points = sampleRoutePath(route, curvature);
  cache.set(curvature, points);
  return points;
}

function nativeEdgeTail(path: string): Point[] {
  const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
  element.setAttribute("d", path);
  const length = element.getTotalLength();
  return [Math.max(0, length - Math.min(0.01, length / 1000)), length].map((distance) => {
    const point = element.getPointAtLength(distance);
    return { x: point.x, y: point.y };
  });
}

function hasTailDirection(points: Point[]): boolean {
  return Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y) > 1e-6;
}

const tailsByPath = new Map<string, Point[]>();

/** 布局动画的实际路径只取末端切线，退化线尾沿既有采样向前寻找方向。 */
export function sampleEdgeTail(path: string): Point[] {
  const cached = tailsByPath.get(path);
  if (cached) return cached;
  const tail = nativeEdgeTail(path);
  const points = hasTailDirection(tail) ? tail : sampleEdgePath(path);
  if (tailsByPath.size >= 512) tailsByPath.delete(tailsByPath.keys().next().value!);
  tailsByPath.set(path, points);
  return points;
}

const edgeTails = new WeakMap<EdgeRoute, Map<string, Point[]>>();

/** SVG 与 GPU 箭头共享末端取样，完整路径采样留给路由形变。 */
export function edgeTailPoints(
  route: EdgeRoute,
  style: string,
  curvature: number,
): Point[] {
  const presentation = (route as PresentedRoute).presentation;
  if (presentation) return presentation.points;
  const key = `${style}:${curvature}`;
  const sampled = edgeSamples.get(route)?.get(key);
  if (sampled) return sampled;
  let cache = edgeTails.get(route);
  if (!cache) {
    cache = new Map();
    edgeTails.set(route, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;
  const tail = nativeEdgeTail(edgeGeometry(route, style, curvature).path);
  const points = hasTailDirection(tail) ? tail : edgePathPoints(route, style, curvature);
  cache.set(key, points);
  return points;
}

/** 箭头方向取实际线尾切线，稳定路由每种样式只采样一次。 */
export function edgePathPoints(route: EdgeRoute, style: string, curvature: number) {
  const presentation = (route as PresentedRoute).presentation;
  if (presentation) return presentation.points;
  let cache = edgeSamples.get(route);
  if (!cache) {
    cache = new Map();
    edgeSamples.set(route, cache);
  }
  const key = `${style}:${curvature}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
  element.setAttribute("d", edgeGeometry(route, style, curvature).path);
  const length = element.getTotalLength();
  const points = Array.from({ length: 49 }, (_, i) => {
    const distance =
      i === 47 ? Math.max(0, length - Math.min(0.01, length / 1000)) : (length * i) / 48;
    const point = element.getPointAtLength(distance);
    return { x: point.x, y: point.y };
  });
  cache.set(key, points);
  return points;
}
