import {
  pointAlongPolyline,
  type EdgeRoute,
  type NodeBox,
  type NodeSides,
  type Point,
  type RouteInput,
  type Routing,
  type Side,
} from "../domain/edgeRouting";
import {
  anchorChange,
  borderAnchor,
  borderDirection,
  interpolateBorderAnchor,
} from "./edgeAnchors";

export const ROUTE_MODE_DELAY_MS = 150;
export const EDGE_TRANSITION_MS = 280;

export type RouteMode = "direct" | "detour" | "avoid";
export type PresentedRoute = EdgeRoute & {
  presentation?: { path: string; points: Point[] };
};

export function routeMode(route: EdgeRoute): RouteMode {
  if (route.waypoints) return "avoid";
  return route.bulge === undefined ? "direct" : "detour";
}

function obstacleRouteChanged(before: EdgeRoute, after: EdgeRoute): boolean {
  return (
    routeMode(before) === "avoid" &&
    routeMode(after) === "avoid" &&
    (before.obstacleRevision ?? 1) !== (after.obstacleRevision ?? 1)
  );
}

interface Snapshot {
  route: PresentedRoute;
  source: NodeBox;
  target: NodeBox;
  points?: Point[];
}

interface Entry {
  source: string;
  target: string;
  pinned: string;
  accepted: Snapshot;
  pending?: { key: string; since: number };
  transition?: {
    from: Snapshot;
    started: number;
    segmentStarted: number;
    sourceDirection: number;
    targetDirection: number;
  };
  shown: PresentedRoute;
  shownSource: NodeBox;
  shownTarget: NodeBox;
}

interface MotionOptions {
  now: number;
  dragging: boolean;
  reducedMotion: boolean;
  style: string;
  curvature: number;
  layoutAnimation?: boolean;
  delayedMotion: boolean;
  settledRoutes?: ReadonlyMap<string, { revision: number; since: number }>;
}

const NORMALS: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

const endpoint = (route: EdgeRoute, source: boolean): Point =>
  source
    ? { x: route.sourceX, y: route.sourceY }
    : { x: route.targetX, y: route.targetY };

/** 累计弧长后单向推进采样游标，避免每个输出点重新遍历整条路径。 */
function resamplePolyline(points: readonly Point[], count: number): Point[] {
  const lengths = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) {
    lengths[i] =
      lengths[i - 1]! +
      Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  const total = lengths[lengths.length - 1]!;
  if (!total) return Array.from({ length: count }, () => points[0]!);
  let segment = 1;
  return Array.from({ length: count }, (_, index) => {
    const distance =
      index === count - 2
        ? Math.max(0, total - Math.min(0.01, total / 1000))
        : (total * index) / (count - 1);
    while (segment < points.length - 1 && lengths[segment]! < distance) segment++;
    const before = points[segment - 1]!,
      after = points[segment]!;
    const length = lengths[segment]! - lengths[segment - 1]!;
    const ratio = length ? (distance - lengths[segment - 1]!) / length : 0;
    return {
      x: before.x + (after.x - before.x) * ratio,
      y: before.y + (after.y - before.y) * ratio,
    };
  });
}

/** 仅管理显示路由，输入的真实避障结果始终保持独立。 */
export class RouteMotionController {
  private readonly entries = new Map<string, Entry>();
  private styleKey = "";
  needsFrame = false;
  nextConfirmationAt: number | null = null;

  constructor(
    private readonly sample: (
      route: EdgeRoute,
      style: string,
      curvature: number,
    ) => Point[],
  ) {}

  private snapshot(route: EdgeRoute, source: NodeBox, target: NodeBox): Snapshot {
    return {
      route,
      source: { ...source },
      target: { ...target },
      points: (route as PresentedRoute).presentation?.points,
    };
  }

  private points(snapshot: Snapshot, options: MotionOptions): Point[] {
    if (!snapshot.points) {
      const sampled = this.sample(snapshot.route, options.style, options.curvature);
      const points =
        sampled.length >= 2
          ? sampled
          : [
              { x: snapshot.route.sourceX, y: snapshot.route.sourceY },
              { x: snapshot.route.targetX, y: snapshot.route.targetY },
            ];
      snapshot.points = points.length === 49 ? points : resamplePolyline(points, 49);
    }
    return snapshot.points;
  }

  private offset(snapshot: Snapshot, source: NodeBox, target: NodeBox) {
    const route = snapshot.route;
    const anchor = (x: number, y: number, before: NodeBox, after: NodeBox) => ({
      x:
        before.width > 0
          ? after.x + ((x - before.x) * after.width) / before.width - x
          : after.x - before.x,
      y:
        before.height > 0
          ? after.y + ((y - before.y) * after.height) / before.height - y
          : after.y - before.y,
    });
    return {
      source: anchor(route.sourceX, route.sourceY, snapshot.source, source),
      target: anchor(route.targetX, route.targetY, snapshot.target, target),
    };
  }

  private changeKey(
    before: Snapshot,
    route: EdgeRoute,
    source: NodeBox,
    target: NodeBox,
  ): string {
    if (obstacleRouteChanged(before.route, route)) {
      return `avoid:obstacle:${route.obstacleRevision ?? 1}`;
    }
    const sourceChange = anchorChange(
      borderAnchor(endpoint(before.route, true), before.route.sourceSide, before.source),
      borderAnchor(endpoint(route, true), route.sourceSide, source),
    );
    const targetChange = anchorChange(
      borderAnchor(endpoint(before.route, false), before.route.targetSide, before.target),
      borderAnchor(endpoint(route, false), route.targetSide, target),
    );
    const mode = routeMode(route);
    if (mode === routeMode(before.route) && !sourceChange && !targetChange) return "";
    return `${mode}:${route.sourceSide}:${route.targetSide}:${sourceChange}:${targetChange}`;
  }

  private movingAnchor(
    before: EdgeRoute,
    after: EdgeRoute,
    box: NodeBox,
    source: boolean,
    progress: number,
    direction: number,
  ) {
    const from = endpoint(before, source),
      to = endpoint(after, source);
    const fromSide = source ? before.sourceSide : before.targetSide;
    const toSide = source ? after.sourceSide : after.targetSide;
    if (box.width <= 0 || box.height <= 0)
      return {
        point: {
          x: from.x + (to.x - from.x) * progress,
          y: from.y + (to.y - from.y) * progress,
        },
        side: toSide,
      };
    return interpolateBorderAnchor(
      borderAnchor(from, fromSide, box),
      borderAnchor(to, toSide, box),
      box,
      progress,
      direction,
    );
  }

  private reverses(
    entry: Entry,
    route: EdgeRoute,
    source: NodeBox,
    target: NodeBox,
  ): boolean {
    const from = entry.transition!.from;
    return [true, false].some((sourceEnd) => {
      const oldSide = sourceEnd ? from.route.sourceSide : from.route.targetSide;
      const currentSide = sourceEnd ? route.sourceSide : route.targetSide;
      if (oldSide !== currentSide) return false;
      const oldAnchor = borderAnchor(
        endpoint(from.route, sourceEnd),
        oldSide,
        sourceEnd ? from.source : from.target,
      );
      const accepted = borderAnchor(
        endpoint(entry.accepted.route, sourceEnd),
        currentSide,
        sourceEnd ? entry.accepted.source : entry.accepted.target,
      );
      const next = borderAnchor(
        endpoint(route, sourceEnd),
        currentSide,
        sourceEnd ? source : target,
      );
      return (
        (accepted.ratio - oldAnchor.ratio) * (next.ratio - accepted.ratio) < -0.00000001
      );
    });
  }

  private attach(
    route: PresentedRoute,
    source: { point: Point; side: Side },
    target: { point: Point; side: Side },
  ): PresentedRoute {
    const junction = (
      previous: Point | undefined,
      old: Point,
      current: { point: Point; side: Side },
    ) => {
      if (!previous) return undefined;
      const length = Math.hypot(previous.x - old.x, previous.y - old.y),
        normal = NORMALS[current.side];
      return {
        x: current.point.x + normal.x * length,
        y: current.point.y + normal.y * length,
      };
    };
    const sourceJunction = junction(route.sourceJunction, endpoint(route, true), source);
    const targetJunction = junction(route.targetJunction, endpoint(route, false), target);
    const trunk = route.labelTrunk;
    return {
      ...route,
      sourceX: source.point.x,
      sourceY: source.point.y,
      sourceSide: source.side,
      targetX: target.point.x,
      targetY: target.point.y,
      targetSide: target.side,
      sourceJunction,
      targetJunction,
      labelTrunk: trunk && {
        ...trunk,
        start: trunk.at === "source" ? source.point : target.point,
        end: (trunk.at === "source" ? sourceJunction : targetJunction) ?? trunk.end,
      },
    };
  }

  private anchored(
    snapshot: Snapshot,
    source: NodeBox,
    target: NodeBox,
    options: MotionOptions,
  ): { route: PresentedRoute; points: Point[] } {
    const by = this.offset(snapshot, source, target),
      original = snapshot.route;
    const shift = (point: Point, delta: Point) => ({
      x: point.x + delta.x,
      y: point.y + delta.y,
    });
    const points = this.points(snapshot, options).map((point, index, all) => {
      const ratio = index / (all.length - 1);
      return {
        x: point.x + by.source.x * (1 - ratio) + by.target.x * ratio,
        y: point.y + by.source.y * (1 - ratio) + by.target.y * ratio,
      };
    });
    const trunk = original.labelTrunk;
    const labelShift = trunk?.at === "target" ? by.target : by.source;
    return {
      points,
      route: {
        ...original,
        sourceX: original.sourceX + by.source.x,
        sourceY: original.sourceY + by.source.y,
        targetX: original.targetX + by.target.x,
        targetY: original.targetY + by.target.y,
        sourceJunction:
          original.sourceJunction && shift(original.sourceJunction, by.source),
        targetJunction:
          original.targetJunction && shift(original.targetJunction, by.target),
        labelTrunk: trunk && {
          ...trunk,
          start: shift(trunk.start, labelShift),
          end: shift(trunk.end, labelShift),
        },
        labelX:
          original.labelX === undefined ? undefined : original.labelX + labelShift.x,
        labelY:
          original.labelY === undefined ? undefined : original.labelY + labelShift.y,
      },
    };
  }

  private present(
    route: PresentedRoute,
    points: Point[],
    ratio = route.labelRatio ?? 0.5,
  ): PresentedRoute {
    if (route.labelTrunk && route.labelRatio === undefined) {
      const trunk = route.labelTrunk;
      const length = points.reduce(
        (sum, point, i) =>
          i === 0
            ? sum
            : sum + Math.hypot(point.x - points[i - 1]!.x, point.y - points[i - 1]!.y),
        0,
      );
      const half =
        Math.hypot(trunk.end.x - trunk.start.x, trunk.end.y - trunk.start.y) / 2;
      const portion = length ? Math.min(1, half / length) : 0;
      ratio = trunk.at === "source" ? portion : 1 - portion;
    }
    const label = pointAlongPolyline(points, ratio);
    return {
      ...route,
      labelX: label.x,
      labelY: label.y,
      presentation: {
        points,
        path: points
          .map((point, i) => `${i ? "L" : "M"} ${point.x},${point.y}`)
          .join(" "),
      },
    };
  }

  private sides(
    raw: Routing,
    shown: ReadonlyMap<string, EdgeRoute>,
    inputs: readonly RouteInput[],
  ) {
    const changed = new Set<string>();
    for (const input of inputs) {
      const previous = raw.edges.get(input.id),
        current = shown.get(input.id);
      if (!previous || !current) continue;
      if (
        previous.sourceSide !== current.sourceSide ||
        previous.sourceX !== current.sourceX ||
        previous.sourceY !== current.sourceY
      )
        changed.add(input.source);
      if (
        previous.targetSide !== current.targetSide ||
        previous.targetX !== current.targetX ||
        previous.targetY !== current.targetY
      )
        changed.add(input.target);
    }
    if (!changed.size) return raw.sides;
    const sides = new Map(raw.sides);
    for (const nodeId of changed) {
      const groups = new Map<Side, Map<string, number[]>>();
      for (const input of inputs) {
        const route = shown.get(input.id);
        if (!route || (input.source !== nodeId && input.target !== nodeId)) continue;
        const source = input.source === nodeId;
        const side = source ? route.sourceSide : route.targetSide;
        const relations = groups.get(side) ?? new Map<string, number[]>();
        const positions = relations.get(input.relation) ?? [];
        positions.push(
          side === "top" || side === "bottom"
            ? source
              ? route.sourceX
              : route.targetX
            : source
              ? route.sourceY
              : route.targetY,
        );
        relations.set(input.relation, positions);
        groups.set(side, relations);
      }
      const nodeSides: NodeSides = {};
      const mean = (positions: number[]) =>
        positions.reduce((sum, value) => sum + value, 0) / positions.length;
      for (const [side, relations] of groups)
        nodeSides[side] = [...relations]
          .sort(([ra, a], [rb, b]) => mean(a) - mean(b) || ra.localeCompare(rb))
          .map(([relation]) => relation);
      sides.set(nodeId, nodeSides);
    }
    return sides;
  }

  update(
    raw: Routing,
    inputs: readonly RouteInput[],
    boxes: ReadonlyMap<string, NodeBox>,
    options: MotionOptions,
  ): Routing {
    if (!options.delayedMotion) {
      this.entries.clear();
      this.needsFrame = false;
      this.nextConfirmationAt = null;
      return raw;
    }
    const styleKey = `${options.style}:${options.curvature}`;
    if (styleKey !== this.styleKey || options.layoutAnimation) {
      this.entries.clear();
      this.styleKey = styleKey;
    }
    this.needsFrame = false;
    this.nextConfirmationAt = null;
    const byId = new Map(inputs.map((input) => [input.id, input]));
    const shown = new Map<string, EdgeRoute>();
    for (const [id, route] of raw.edges) {
      const input = byId.get(id),
        source = input && boxes.get(input.source),
        target = input && boxes.get(input.target);
      if (!input || !source || !target || options.layoutAnimation) {
        this.entries.delete(id);
        shown.set(id, route);
        continue;
      }
      let entry = this.entries.get(id);
      const pinned = `${input.sourceSide ?? ""}:${input.targetSide ?? ""}`;
      if (
        !entry ||
        entry.source !== input.source ||
        entry.target !== input.target ||
        entry.pinned !== pinned
      ) {
        entry = {
          source: input.source,
          target: input.target,
          pinned,
          accepted: this.snapshot(route, source, target),
          shown: route,
          shownSource: { ...source },
          shownTarget: { ...target },
        };
        this.entries.set(id, entry);
      }
      const changedObstacle = obstacleRouteChanged(entry.accepted.route, route);
      const continuing =
        entry.transition &&
        !changedObstacle &&
        routeMode(route) === routeMode(entry.accepted.route) &&
        route.sourceSide === entry.accepted.route.sourceSide &&
        route.targetSide === entry.accepted.route.targetSide;
      const changed = this.changeKey(entry.accepted, route, source, target);
      if (
        continuing &&
        changed &&
        entry.transition &&
        this.reverses(entry, route, source, target)
      ) {
        const from = this.snapshot(entry.shown, entry.shownSource, entry.shownTarget);
        entry.transition.from = from;
        entry.transition.segmentStarted = options.now;
        entry.transition.sourceDirection = borderDirection(
          borderAnchor(endpoint(from.route, true), from.route.sourceSide, from.source),
          borderAnchor(endpoint(route, true), route.sourceSide, source),
          source,
        );
        entry.transition.targetDirection = borderDirection(
          borderAnchor(endpoint(from.route, false), from.route.targetSide, from.target),
          borderAnchor(endpoint(route, false), route.targetSide, target),
          target,
        );
      }
      const key = continuing ? "" : changed;
      if (key) {
        if (entry.pending?.key !== key) entry.pending = { key, since: options.now };
        const settled = options.settledRoutes?.get(id);
        if (
          changedObstacle &&
          settled?.revision === (route.obstacleRevision ?? 1) &&
          Number.isFinite(settled.since)
        ) {
          entry.pending.since = Math.min(entry.pending.since, settled.since);
        }
        const confirmReleasedPort =
          !options.dragging &&
          !changedObstacle &&
          routeMode(route) === routeMode(entry.accepted.route);
        if (
          confirmReleasedPort ||
          options.now - entry.pending.since >= ROUTE_MODE_DELAY_MS
        ) {
          const from = this.snapshot(entry.shown, entry.shownSource, entry.shownTarget);
          entry.accepted = this.snapshot(route, source, target);
          entry.transition = options.reducedMotion
            ? undefined
            : {
                from,
                started: options.now,
                segmentStarted: options.now,
                sourceDirection: borderDirection(
                  borderAnchor(
                    endpoint(from.route, true),
                    from.route.sourceSide,
                    from.source,
                  ),
                  borderAnchor(endpoint(route, true), route.sourceSide, source),
                  source,
                ),
                targetDirection: borderDirection(
                  borderAnchor(
                    endpoint(from.route, false),
                    from.route.targetSide,
                    from.target,
                  ),
                  borderAnchor(endpoint(route, false), route.targetSide, target),
                  target,
                ),
              };
          entry.pending = undefined;
        }
      } else {
        entry.pending = undefined;
        if (entry.accepted.route !== route)
          entry.accepted = this.snapshot(route, source, target);
      }
      if (options.reducedMotion) entry.transition = undefined;
      const transition = entry.transition;
      if (transition && options.now - transition.started >= EDGE_TRANSITION_MS)
        entry.transition = undefined;
      if (entry.transition) {
        const before = this.anchored(entry.transition.from, source, target, options);
        const after = this.anchored(entry.accepted, source, target, options);
        const progress =
          1 -
          (1 -
            Math.min(
              1,
              (options.now - entry.transition.segmentStarted) /
                (entry.transition.started +
                  EDGE_TRANSITION_MS -
                  entry.transition.segmentStarted),
            )) **
            3;
        const sourceAnchor = this.movingAnchor(
          before.route,
          after.route,
          source,
          true,
          progress,
          entry.transition.sourceDirection,
        );
        const targetAnchor = this.movingAnchor(
          before.route,
          after.route,
          target,
          false,
          progress,
          entry.transition.targetDirection,
        );
        const first = sourceAnchor.point,
          last = targetAnchor.point;
        const oldFirst = before.points[0]!,
          oldLast = before.points[before.points.length - 1]!;
        const newFirst = after.points[0]!,
          newLast = after.points[after.points.length - 1]!;
        const points = before.points.map((point, index, all) => {
          const ratio = index / (all.length - 1),
            next = after.points[index]!;
          const sourceX = first.x - (oldFirst.x * (1 - progress) + newFirst.x * progress);
          const sourceY = first.y - (oldFirst.y * (1 - progress) + newFirst.y * progress);
          const targetX = last.x - (oldLast.x * (1 - progress) + newLast.x * progress);
          const targetY = last.y - (oldLast.y * (1 - progress) + newLast.y * progress);
          return {
            x:
              point.x * (1 - progress) +
              next.x * progress +
              sourceX * (1 - ratio) +
              targetX * ratio,
            y:
              point.y * (1 - progress) +
              next.y * progress +
              sourceY * (1 - ratio) +
              targetY * ratio,
          };
        });
        points[0] = first;
        points[points.length - 1] = last;
        const attached = this.attach(after.route, sourceAnchor, targetAnchor);
        for (const [index, anchor] of [
          [1, sourceAnchor],
          [points.length - 2, targetAnchor],
        ] as const) {
          const normal = NORMALS[anchor.side],
            point = points[index]!;
          if (
            (point.x - anchor.point.x) * normal.x +
              (point.y - anchor.point.y) * normal.y <=
            0
          ) {
            points[index] = {
              x: anchor.point.x + normal.x,
              y: anchor.point.y + normal.y,
            };
          }
        }
        entry.shown = this.present(attached, points);
      } else if (entry.pending) {
        const by = this.offset(entry.accepted, source, target);
        if (by.source.x || by.source.y || by.target.x || by.target.y) {
          const anchored = this.anchored(entry.accepted, source, target, options);
          entry.shown = this.present(anchored.route, anchored.points);
        } else entry.shown = entry.accepted.route;
      } else entry.shown = entry.accepted.route;
      if (entry.pending) {
        const deadline = entry.pending.since + ROUTE_MODE_DELAY_MS;
        this.nextConfirmationAt = Math.min(this.nextConfirmationAt ?? deadline, deadline);
      }
      this.needsFrame ||= !!entry.transition;
      entry.shownSource = { ...source };
      entry.shownTarget = { ...target };
      shown.set(id, entry.shown);
    }
    for (const id of this.entries.keys()) if (!raw.edges.has(id)) this.entries.delete(id);
    const unchanged =
      raw.edges.size === shown.size &&
      [...shown].every(([id, route]) => raw.edges.get(id) === route);
    return unchanged ? raw : { edges: shown, sides: this.sides(raw, shown, inputs) };
  }
}
