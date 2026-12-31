import {
  SIDE_NAMES,
  OBSTACLE_MARGIN,
  segmentHitsBox,
  type EdgeRoute,
  type NodeSides,
  type NodeBox,
  type Point,
  type Routing,
} from "../domain/edgeRouting";

/** 节点内容没变时复用 data，拖动位置不应让自定义节点正文重新渲染。 */
export function nodeContentUnchanged(
  previous: { source: { data: unknown }; sides: unknown } | undefined,
  nextData: unknown,
  nextSides: unknown,
): boolean {
  return (
    previous !== undefined &&
    previous.source.data === nextData &&
    previous.sides === nextSides
  );
}

type Link = { id: string; source: string; target: string };

export interface LiveScope<T extends Link> {
  /** 喂给 routeEdges 的边，范围比 output 大，保证两端连接点完整。 */
  input: T[];
  /** 拖动时真正更新到界面的边。 */
  output: Set<string>;
  /** 端点被移动或路径被移动障碍碰到，停稳后主动优化这些边。 */
  directlyAffected: Set<string>;
  /** 拖动时更新关系色段的节点。 */
  sideNodes: Set<string>;
}

function expandRing(seed: ReadonlySet<string>, edges: readonly Link[]): Set<string> {
  const next = new Set(seed);
  for (const edge of edges) {
    if (seed.has(edge.source) || seed.has(edge.target)) {
      next.add(edge.source);
      next.add(edge.target);
    }
  }
  return next;
}

/** 三圈输入、一圈输出：实测和全量路由的结果完全一致，少于三圈会算错连接点。 */
export function liveRouteScope<T extends Link>(
  edges: readonly T[],
  moving: ReadonlySet<string>,
  affectedEdges: ReadonlySet<string> = new Set(),
): LiveScope<T> {
  const seeds = new Set(moving);
  for (const edge of edges) {
    if (!affectedEdges.has(edge.id)) continue;
    seeds.add(edge.source);
    seeds.add(edge.target);
  }
  const ring1 = expandRing(seeds, edges);
  const ring2 = expandRing(ring1, edges);
  const ring3 = expandRing(ring2, edges);
  const touches = (set: ReadonlySet<string>, edge: Link) =>
    set.has(edge.source) || set.has(edge.target);
  return {
    input: edges.filter((edge) => touches(ring3, edge)),
    output: new Set(edges.filter((edge) => touches(ring1, edge)).map((edge) => edge.id)),
    directlyAffected: new Set([
      ...affectedEdges,
      ...edges.filter((edge) => touches(moving, edge)).map((edge) => edge.id),
    ]),
    sideNodes: ring2,
  };
}

/** 拖动障碍也会影响未连接它的边，本次拖动内保留这些边以便离开后恢复。 */
export class ObstacleDragScope {
  private readonly affected = new Set<string>();
  private readonly original: NodeBox[];
  private readonly paths = new WeakMap<
    EdgeRoute,
    { points: readonly Point[]; bounds: NodeBox }
  >();
  private cachedScope: LiveScope<Link> | null = null;
  private cachedEdges: readonly Link[] | null = null;
  private cachedCount = -1;

  constructor(
    private readonly moving: ReadonlySet<string>,
    boxes: ReadonlyMap<string, NodeBox>,
    private readonly sample: (route: EdgeRoute) => readonly Point[],
  ) {
    this.original = [...moving].flatMap((id) => {
      const box = boxes.get(id);
      return box ? [{ ...box }] : [];
    });
  }

  private path(route: EdgeRoute) {
    let cached = this.paths.get(route);
    if (!cached) {
      const points = this.sample(route);
      const xs = [route.sourceX, route.targetX, ...points.map((point) => point.x)];
      const ys = [route.sourceY, route.targetY, ...points.map((point) => point.y)];
      const x = Math.min(...xs),
        y = Math.min(...ys);
      cached = {
        points,
        bounds: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
      };
      this.paths.set(route, cached);
    }
    return cached;
  }

  scope<T extends Link>(
    edges: readonly T[],
    routing: Routing,
    boxes: ReadonlyMap<string, NodeBox>,
  ): LiveScope<T> {
    const grow = (box: NodeBox): NodeBox => ({
      x: box.x - OBSTACLE_MARGIN,
      y: box.y - OBSTACLE_MARGIN,
      width: box.width + OBSTACLE_MARGIN * 2,
      height: box.height + OBSTACLE_MARGIN * 2,
    });
    const original = this.original.map(grow);
    const current = [...this.moving].flatMap((id) =>
      boxes.has(id) ? [grow(boxes.get(id)!)] : [],
    );
    const overlaps = (a: NodeBox, b: NodeBox) =>
      a.x <= b.x + b.width &&
      a.x + a.width >= b.x &&
      a.y <= b.y + b.height &&
      a.y + a.height >= b.y;
    for (const edge of edges) {
      if (
        this.affected.has(edge.id) ||
        this.moving.has(edge.source) ||
        this.moving.has(edge.target)
      )
        continue;
      const route = routing.edges.get(edge.id);
      if (!route) continue;
      const path = this.path(route);
      const previousObstacle =
        (route.waypoints || route.bulge !== undefined) &&
        original.some((box) => overlaps(path.bounds, box));
      const blocked = [...original, ...current].some(
        (box) =>
          overlaps(path.bounds, box) &&
          (segmentHitsBox(
            { x: route.sourceX, y: route.sourceY },
            { x: route.targetX, y: route.targetY },
            box,
          ) ||
            path.points.some(
              (point, i) => i > 0 && segmentHitsBox(path.points[i - 1]!, point, box),
            )),
      );
      if (previousObstacle || blocked) this.affected.add(edge.id);
    }
    if (
      !this.cachedScope ||
      this.cachedEdges !== edges ||
      this.cachedCount !== this.affected.size
    ) {
      this.cachedScope = liveRouteScope(edges, this.moving, this.affected);
      this.cachedEdges = edges;
      this.cachedCount = this.affected.size;
    }
    return this.cachedScope as LiveScope<T>;
  }
}

const samePoint = (a?: Point, b?: Point) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y);
const samePoints = (a?: readonly Point[], b?: readonly Point[]) =>
  a === b ||
  (!!a && !!b && a.length === b.length && a.every((point, i) => samePoint(point, b[i])));

export function sameRouteGeometry(a: EdgeRoute, b: EdgeRoute): boolean {
  return (
    a.sourceSide === b.sourceSide &&
    a.targetSide === b.targetSide &&
    a.sourceX === b.sourceX &&
    a.sourceY === b.sourceY &&
    a.targetX === b.targetX &&
    a.targetY === b.targetY &&
    a.obstacleRevision === b.obstacleRevision &&
    a.bulge === b.bulge &&
    a.smoothPath === b.smoothPath &&
    samePoint(a.sourceJunction, b.sourceJunction) &&
    samePoint(a.targetJunction, b.targetJunction) &&
    samePoints(a.waypoints, b.waypoints)
  );
}

export function sameNodeSides(
  a: NodeSides | undefined,
  b: NodeSides | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return SIDE_NAMES.every((side) => {
    const x = a[side] ?? [];
    const y = b[side] ?? [];
    return x.length === y.length && x.every((relation, i) => relation === y[i]);
  });
}

/** 形状没变的线和色段沿用旧对象，React 和 React Flow 就不会重渲染它们。 */
export function mergeLiveRouting(
  base: Routing,
  live: Routing,
  scope: { output: ReadonlySet<string>; sideNodes: ReadonlySet<string> },
): Routing {
  let edges = base.edges;
  let sides = base.sides;
  for (const id of scope.output) {
    const next = live.edges.get(id);
    const previous = base.edges.get(id);
    if (!next || (previous && sameRouteGeometry(previous, next))) continue;
    if (edges === base.edges) edges = new Map(base.edges);
    edges.set(id, next);
  }
  for (const id of scope.sideNodes) {
    const next = live.sides.get(id);
    if (!next || sameNodeSides(base.sides.get(id), next)) continue;
    if (sides === base.sides) sides = new Map(base.sides);
    sides.set(id, next);
  }
  return edges === base.edges && sides === base.sides ? base : { edges, sides };
}
