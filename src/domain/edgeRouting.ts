/**
 * 连线走向：根据两个节点的相对位置决定连线从哪一面出发、落在哪一面，
 * 并把每一面按关系种类均分成若干段，同一种关系的线落在自己那一段上。
 * 只影响显示，不改变任何科研关系，也不写入数据。
 */

export type Side = "top" | "right" | "bottom" | "left";

export const SIDE_NAMES: readonly Side[] = ["top", "right", "bottom", "left"];

export const isSide = (value: unknown): value is Side =>
  SIDE_NAMES.includes(value as Side);

/** 用户手动固定的连接面。null 表示这一端仍按位置自动选择。 */
export interface EdgeAnchor {
  edgeKey: string;
  sourceSide: Side | null;
  targetSide: Side | null;
}

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

type IndexedBox = { id: string; box: NodeBox };
type BoxBounds = { minX: number; minY: number; maxX: number; maxY: number };

/** 节点障碍空间索引：每次路由只检查路径附近的节点，避免逐边扫描全图。 */
export class NodeSpatialIndex {
  private readonly cells = new Map<string, IndexedBox[]>();

  constructor(
    private readonly boxes: ReadonlyMap<string, NodeBox>,
    private readonly cellSize = 240,
  ) {
    for (const [id, box] of boxes) this.insert({ id, box });
  }

  private range(bounds: BoxBounds) {
    return {
      minX: Math.floor(bounds.minX / this.cellSize),
      minY: Math.floor(bounds.minY / this.cellSize),
      maxX: Math.floor(bounds.maxX / this.cellSize),
      maxY: Math.floor(bounds.maxY / this.cellSize),
    };
  }

  private insert(entry: IndexedBox) {
    const { minX, minY, maxX, maxY } = this.range({
      minX: entry.box.x,
      minY: entry.box.y,
      maxX: entry.box.x + entry.box.width,
      maxY: entry.box.y + entry.box.height,
    });
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        const key = `${x}\n${y}`;
        const list = this.cells.get(key) ?? [];
        list.push(entry);
        this.cells.set(key, list);
      }
    }
  }

  query(bounds: BoxBounds): IndexedBox[] {
    const range = this.range(bounds);
    const found = new Map<string, IndexedBox>();
    for (let x = range.minX; x <= range.maxX; x++) {
      for (let y = range.minY; y <= range.maxY; y++) {
        for (const entry of this.cells.get(`${x}\n${y}`) ?? []) {
          found.set(entry.id, entry);
        }
      }
    }
    return [...found.values()];
  }

  queryPoints(points: readonly Point[], margin = 0): IndexedBox[] {
    if (!points.length) return [];
    return this.query({
      minX: Math.min(...points.map((point) => point.x)) - margin,
      minY: Math.min(...points.map((point) => point.y)) - margin,
      maxX: Math.max(...points.map((point) => point.x)) + margin,
      maxY: Math.max(...points.map((point) => point.y)) + margin,
    });
  }

  intersectsSegment(a: Point, b: Point): boolean {
    const range = this.range({
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    });
    for (let x = range.minX; x <= range.maxX; x++) {
      for (let y = range.minY; y <= range.maxY; y++) {
        for (const entry of this.cells.get(`${x}\n${y}`) ?? []) {
          if (segmentHitsBox(a, b, entry.box)) return true;
        }
      }
    }
    return false;
  }
}

export interface RouteInput {
  id: string;
  source: string;
  target: string;
  relation: string;
  sourceSide?: Side | null;
  targetSide?: Side | null;
}

export interface Point {
  x: number;
  y: number;
}

/** 按弧长在折线上取点，供形状过渡时把关系名固定在当前可见的线上。 */
export function pointAlongPolyline(points: readonly Point[], ratio: number): Point {
  if (!points.length) return { x: 0, y: 0 };
  const lengths = points.map((point, i) => i ? Math.hypot(point.x - points[i - 1]!.x, point.y - points[i - 1]!.y) : 0);
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * Math.max(0, Math.min(1, ratio));
  for (let i = 1; i < points.length; i++) {
    const length = lengths[i]!;
    if (length > 0 && remaining <= length) {
      const t = remaining / length;
      return { x: points[i - 1]!.x + (points[i]!.x - points[i - 1]!.x) * t, y: points[i - 1]!.y + (points[i]!.y - points[i - 1]!.y) * t };
    }
    remaining -= length;
  }
  return points.at(-1)!;
}

export interface EdgeRoute {
  /** 当前内存避障走廊的修订。端点重接沿用，接受新走廊时递增。 */
  obstacleRevision?: number;
  /** 避开节点的折线路径，含主干两端，渲染时按这些点绘制。 */
  waypoints?: Point[];
  /** 经碰撞检查的平滑避障曲线。 */
  smoothPath?: string;
  smoothSamples?: Point[];
  sourceSide: Side;
  targetSide: Side;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  /**
   * 合并时这一端和同组的线共用一根主干：从连接点直着伸出到分叉点，再各自走向对端。
   * 没有合并的一端没有分叉点。
   */
  sourceJunction?: Point;
  targetJunction?: Point;
  /**
   * 关系名标在哪里：own 标在自己线上（没有合并）；trunk 沿代表连线的实际路径居中，一组只标一次；
   * none 不标（同组的另一条线已经标了）。
   */
  label: "own" | "trunk" | "none";
  /** 起点（或终点）这一端和哪些线合成了一根主干（含自己）；没合并时没有。右键主干可整束删除。 */
  sourceBundle?: string[];
  targetBundle?: string[];
  /** label 为 trunk 时，这根主干上的全部线：聚焦渐隐时关系名按其中最清楚的一条显示。 */
  labelBundle?: string[];
  /** 这组关系名所在的公共主干：start 在节点上，end 是汇合点。文字只能落在这一段上。 */
  labelTrunk?: { start: Point; end: Point; at: "source" | "target" };
  labelX?: number;
  labelY?: number;
  /** 标签在完整路径中的弧长比例，过渡时继续贴在线上。 */
  labelRatio?: number;
  /** 短线空间不足时限制标签宽度，悬停可查看完整文字。 */
  labelMaxWidth?: number;
  /**
   * 绕行时弧线最外点的坐标：两端走左右面时是 x，走上下面时是 y。
   * 两端中间有别的节点挡着才会绕行，见 detourSides。
   */
  bulge?: number;
}

export interface RouteOptions {
  previousRoutes?: ReadonlyMap<string, EdgeRoute>;
  optimizeRoutes?: boolean;
  onObstacleSearch?: (edgeId: string) => void;
  onObstacleOptimization?: (edgeId: string) => void;
  /** 非贝塞尔线型使用画布实际绘制的路径作避障检测。 */
  sampleObstaclePath?: (route: EdgeRoute) => readonly Point[];
  /** 排版内部评分可跳过避障，避免在候选坐标上重复搜索。 */
  avoidObstacles?: boolean;
  /** 只给这些线做避障搜索；不传时全部都做。拖动时其余线的结果不会用到。 */
  obstacleEdges?: ReadonlySet<string>;
  /** 排版内部评分只要走向，不用算关系名位置。 */
  skipLabels?: boolean;
  /** 同一节点同一面、同一种关系、同一方向的多条线合成一根主干。 */
  bundle?: boolean;
  /** 曲线弯曲程度，判断连线会不会穿过别的节点时按画出来的形状算。 */
  curvature?: number;
  /** 当前界面的关系名称，用于给合并标签预留空间。 */
  relationLabels?: Readonly<Record<string, string>>;
  /** 界面可按实际绘制的 SVG 路径提供采样，包含主干和绕行。 */
  samplePath?: (route: EdgeRoute) => readonly Point[];
}

/** 每个节点每一面从起点到终点依次显示的关系。上下两面从左到右，左右两面从上到下。 */
export type NodeSides = Partial<Record<Side, string[]>>;

export interface Routing {
  edges: Map<string, EdgeRoute>;
  sides: Map<string, NodeSides>;
}

const centerOf = (box: NodeBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

type Orientation = "vertical" | "horizontal";

/** 排版成层的图，层方向上的坐标种类更少；手动拖乱后两边差不多，就返回 null。 */
function inferOrientation(boxes: ReadonlyMap<string, NodeBox>): Orientation | null {
  const all = [...boxes.values()];
  const xs = new Set(all.map((box) => box.x)).size;
  const ys = new Set(all.map((box) => box.y)).size;
  if (ys === 1 && xs > 1) return "horizontal";
  if (xs === 1 && ys > 1) return "vertical";
  if (ys < xs) return "vertical";
  if (xs < ys) return "horizontal";
  return null;
}

/**
 * 只在一个方向上有空隙时走那个方向。两个方向都有空隙（斜向）时跟随图的排版方向，
 * 这样上下排版的连线都走上下面，左右排版的都走左右面。判断不出方向时比较空隙大小，
 * 而不是中心点距离，否则节点宽度会让连线偏向上下两面。
 */
function pickSides(a: NodeBox, b: NodeBox, orientation: Orientation | null): [Side, Side] {
  const from = centerOf(a);
  const to = centerOf(b);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const gapX = Math.abs(dx) - (a.width + b.width) / 2;
  const gapY = Math.abs(dy) - (a.height + b.height) / 2;
  if (orientation === "horizontal" && gapX > 0) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  if (orientation === "vertical" && gapY > 0) return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
  const diagonal = gapX > 0 && gapY > 0;
  const horizontal = diagonal && orientation ? orientation === "horizontal" : gapX > gapY;
  if (horizontal) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

/** 线段是否穿过矩形（Liang–Barsky 裁剪）。 */
export function segmentHitsBox(a: Point, b: Point, box: NodeBox): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a.x - box.x],
    [dx, box.x + box.width - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.height - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

/** 节点外留一点余量再判断遮挡，擦边而过也算挡住。 */
export const OBSTACLE_MARGIN = 8;

/** 设置里“曲线程度”的默认值，和原来 React Flow 曲线的形状相同。 */
export const DEFAULT_CURVATURE = 0.5;

/**
 * 三次贝塞尔曲线的两个控制点：从端点沿连接面的法线伸出，长度是两端在法线方向距离的 curvature 倍。
 * 对端在背后（距离为负）时按 React Flow 的做法向外弯一段，保证线先离开节点再拐回来。
 */
export function bezierControls(
  p0: Point,
  s0: Side,
  p3: Point,
  s1: Side,
  curvature: number,
): [Point, Point] {
  const control = (p: Point, side: Side, other: Point): Point => {
    const n = NORMAL[side];
    const distance = (other.x - p.x) * n.x + (other.y - p.y) * n.y;
    const offset = distance >= 0 ? curvature * distance : 6.25 * Math.sqrt(-distance);
    return { x: p.x + n.x * offset, y: p.y + n.y * offset };
  };
  return [control(p0, s0, p3), control(p3, s1, p0)];
}

export function bezierAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** 曲线上取的点，用来判断会不会穿过别的节点。 */
function samplePath(p0: Point, s0: Side, p3: Point, s1: Side, curvature: number): Point[] {
  const [p1, p2] = bezierControls(p0, s0, p3, s1, curvature);
  const points: Point[] = [];
  for (let i = 0; i <= 20; i++) points.push(bezierAt(p0, p1, p2, p3, i / 20));
  return points;
}

/**
 * 两端之间有别的节点挡着时，直走会从那个节点背后穿过，看起来像 A→B→C 接力。
 * 这时两端都改走同一侧（上下走向的改走左右，左右走向的改走上下），连线从外面绕过去。
 * 绕向挡路节点少的那一边。没有挡路的节点时返回 null。
 */
function detourSides(
  source: string,
  target: string,
  sides: [Side, Side],
  boxes: ReadonlyMap<string, NodeBox>,
  spatial: NodeSpatialIndex,
  curvature: number,
): { sides: [Side, Side]; bulge: number } | null {
  const a = boxes.get(source)!;
  const b = boxes.get(target)!;
  const from = centerOf(a);
  const to = centerOf(b);
  // 按画出来的曲线取点判断，而不是两个中心的直线：上下排版里连到同层远处的线
  // 中心连线会扫过整排节点，实际曲线却是从下面进去的，并不挡。
  const curve = samplePath(
    pointOn(a, sides[0], 0.5),
    sides[0],
    pointOn(b, sides[1], 0.5),
    sides[1],
    curvature,
  );
  const blockers: NodeBox[] = [];
  for (const { id, box } of spatial.queryPoints(curve, OBSTACLE_MARGIN)) {
    if (id === source || id === target) continue;
    const grown = {
      x: box.x - OBSTACLE_MARGIN,
      y: box.y - OBSTACLE_MARGIN,
      width: box.width + OBSTACLE_MARGIN * 2,
      height: box.height + OBSTACLE_MARGIN * 2,
    };
    const hit = curve.some((p, i) => i > 0 && segmentHitsBox(curve[i - 1]!, p, grown));
    if (hit) blockers.push(box);
  }
  if (blockers.length === 0) return null;
  const vertical = sides[0] === "top" || sides[0] === "bottom";
  const mid = vertical ? (from.x + to.x) / 2 : (from.y + to.y) / 2;
  const blockerMid =
    blockers.reduce((sum, box) => sum + (vertical ? centerOf(box).x : centerOf(box).y), 0) /
    blockers.length;
  // 弧线最外点要越过两端和挡路节点最外的那条边，再留出间距。
  const all = [a, b, ...blockers];
  if (vertical) {
    return blockerMid <= mid
      ? { sides: ["right", "right"], bulge: Math.max(...all.map((x) => x.x + x.width)) + DETOUR_GAP }
      : { sides: ["left", "left"], bulge: Math.min(...all.map((x) => x.x)) - DETOUR_GAP };
  }
  return blockerMid <= mid
    ? { sides: ["bottom", "bottom"], bulge: Math.max(...all.map((x) => x.y + x.height)) + DETOUR_GAP }
    : { sides: ["top", "top"], bulge: Math.min(...all.map((x) => x.y)) - DETOUR_GAP };
}

const DETOUR_GAP = 28;

interface EdgeEnd {
  edgeId: string;
  relation: string;
  /** 对端节点在这一面方向上的坐标，用来排序以减少交叉。 */
  order: number;
  end: "source" | "target";
  other: NodeBox;
}

/**
 * 主干按节点间距、分支跨度和标签宽度分叉，为关系名和节点之间留出空间。
 * 上下、左右分别限制长度，距离很近时也不越过对端。
 */
const TRUNK_RATIO = 0.2;
const TRUNK_GAP_SHARE = 0.6;
const TRUNK_BOTH_ENDS_SHARE = 0.8;
const TRUNK_NODE_MARGIN = 8;
const OBSTACLE_GRID_MARGIN = 10;
const TRUNK_LIMITS: Record<"vertical" | "horizontal", { min: number; max: number }> = {
  vertical: { min: 40, max: 100 },
  horizontal: { min: 72, max: 160 },
};

const NORMAL: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** 从这一面的连接点沿法线方向到对端节点最近一面的距离；对端在背后或重叠时为负。 */
function gapTo(point: Point, side: Side, other: NodeBox): number {
  switch (side) {
    case "top":
      return point.y - (other.y + other.height);
    case "bottom":
      return other.y - point.y;
    case "left":
      return point.x - (other.x + other.width);
    case "right":
      return other.x - point.x;
  }
}

export function routeEdges(
  edges: readonly RouteInput[],
  boxes: ReadonlyMap<string, NodeBox>,
  options: RouteOptions = {},
): Routing {
  const routes = new Map<string, EdgeRoute>();
  const sides = new Map<string, NodeSides>();
  const ends = new Map<string, EdgeEnd[]>();
  const bundles: { members: EdgeEnd[]; point: Point; side: Side; trunk: number; nodeId: string }[] = [];
  const orientation = inferOrientation(boxes);
  const spatial = new NodeSpatialIndex(boxes);
  let obstacleGrid: ObstacleGrid | undefined;

  const addEnd = (nodeId: string, side: Side, other: NodeBox, end: EdgeEnd["end"], edge: RouteInput) => {
    const center = centerOf(other);
    const list = ends.get(`${nodeId}\n${side}`) ?? [];
    list.push({
      edgeId: edge.id,
      relation: edge.relation,
      order: side === "top" || side === "bottom" ? center.x : center.y,
      end,
      other,
    });
    ends.set(`${nodeId}\n${side}`, list);
  };

  for (const edge of edges) {
    const a = boxes.get(edge.source);
    const b = boxes.get(edge.target);
    if (!a || !b || edge.source === edge.target) continue;
    const picked = pickSides(a, b, orientation);
    // 手动固定了任一端时尊重用户的选择，不再自动绕行。
    const pinned = Boolean(edge.sourceSide || edge.targetSide);
    // 分层图的前进连线保持主方向；受阻时在端点分配完成后搜索避障路径。
    const forward = orientation === "horizontal" ? b.x > a.x + a.width : orientation === "vertical" ? b.y > a.y + a.height : false;
    const detour = pinned || forward || options.avoidObstacles === false
      ? null
      : detourSides(
          edge.source,
          edge.target,
          picked,
          boxes,
          spatial,
          options.curvature ?? DEFAULT_CURVATURE,
        );
    const [autoSource, autoTarget] = detour?.sides ?? picked;
    const sourceSide = edge.sourceSide ?? autoSource;
    const targetSide = edge.targetSide ?? autoTarget;
    routes.set(edge.id, {
      sourceSide,
      targetSide,
      sourceX: 0,
      sourceY: 0,
      targetX: 0,
      targetY: 0,
      label: "own",
      ...(detour ? { bulge: detour.bulge } : {}),
    });
    addEnd(edge.source, sourceSide, b, "source", edge);
    addEnd(edge.target, targetSide, a, "target", edge);
  }

  for (const [key, list] of ends) {
    const [nodeId, sideName] = key.split("\n") as [string, Side];
    const box = boxes.get(nodeId)!;

    const groups = new Map<string, EdgeEnd[]>();
    for (const end of list) {
      const group = groups.get(end.relation) ?? [];
      group.push(end);
      groups.set(end.relation, group);
    }
    const mean = (group: EdgeEnd[]) => group.reduce((sum, e) => sum + e.order, 0) / group.length;
    // 关系名作为第二排序键，保证同样的输入总是得到同样的结果。
    const ordered = [...groups.entries()].sort(
      ([ra, a], [rb, b]) => mean(a) - mean(b) || ra.localeCompare(rb),
    );

    const nodeSides = sides.get(nodeId) ?? {};
    nodeSides[sideName] = ordered.map(([relation]) => relation);
    sides.set(nodeId, nodeSides);

    const setPoint = (end: EdgeEnd, point: Point, junction?: Point) => {
      const route = routes.get(end.edgeId)!;
      if (end.end === "source") {
        route.sourceX = point.x;
        route.sourceY = point.y;
        route.sourceJunction = junction;
      } else {
        route.targetX = point.x;
        route.targetY = point.y;
        route.targetJunction = junction;
      }
    };
    const byOrder = (a: EdgeEnd, b: EdgeEnd) => a.order - b.order || a.edgeId.localeCompare(b.edgeId);

    ordered.forEach(([, group], groupIndex) => {
      if (!options.bundle) {
        const sorted = [...group].sort(byOrder);
        sorted.forEach((end, endIndex) => {
          const ratio = (groupIndex + (endIndex + 0.5) / sorted.length) / ordered.length;
          setPoint(end, pointOn(box, sideName, ratio));
        });
        return;
      }
      // 合并：同一连接面上同一种关系共用一个连接点，不再区分流入还是流出。
      // 这样“背景 → 结论”和“结论 → 汇总”都会沿同一根关系主干连续绘制。
      const parts = [[...group].sort(byOrder)];
      parts.forEach((part, partIndex) => {
        const ratio = (groupIndex + (partIndex + 0.5) / parts.length) / ordered.length;
        const point = pointOn(box, sideName, ratio);
        if (part.length < 2) {
          part.forEach((end, index) => setPoint(end, pointOn(box, sideName,
            (groupIndex + (partIndex + (index + 0.5) / part.length) / parts.length) / ordered.length)));
          return;
        }
        const gap = Math.min(...part.map((end) => gapTo(point, sideName, end.other)));
        const limits = TRUNK_LIMITS[sideName === "left" || sideName === "right" ? "horizontal" : "vertical"];
        const horizontal = sideName === "left" || sideName === "right";
        const text = options.relationLabels?.[part[0]!.relation];
        // 汉字按完整字宽、拉丁字符按半字宽估算，标签两侧各保留十六像素。
        const textWidth = text ? [...text].reduce((width, char) => width + (/[^\x00-\xff]/.test(char) ? 14 : 8), 0) + 8 : 36;
        const labelRoom = horizontal ? textWidth + 32 : 54;
        const spread = Math.max(...part.map(e => e.order)) - Math.min(...part.map(e => e.order));
        const desired = Math.max(limits.min, labelRoom, gap * TRUNK_RATIO, Math.min(spread * 0.3, limits.max));
        // 主干要放得下关系名，最多占节点间空隙的六成，其余留给曲线分支；两端都合并的线在下面再统一收紧。
        let trunk = gap > 0 ? Math.min(gap * TRUNK_GAP_SHARE, Math.max(limits.max, labelRoom), desired) : 0;
        // 主干是直线，前方有别的节点时停在它前面。
        const normal = NORMAL[sideName];
        const reach = (length: number) => ({ x: point.x + normal.x * length, y: point.y + normal.y * length });
        const foreignClearance = options.avoidObstacles === false ? TRUNK_NODE_MARGIN : OBSTACLE_GRID_MARGIN + 1;
        for (const { id, box: other } of spatial.queryPoints([point, reach(trunk)], foreignClearance)) {
          if (id === nodeId) continue;
          const margin = part.some((end) => end.other === other) ? TRUNK_NODE_MARGIN : foreignClearance;
          const grown = { x: other.x - margin, y: other.y - margin, width: other.width + margin * 2, height: other.height + margin * 2 };
          if (segmentHitsBox(point, reach(trunk), grown)) {
            trunk = Math.min(trunk, Math.max(0, gapTo(point, sideName, grown)));
          }
        }
        for (const end of part) setPoint(end, point, reach(trunk));
        bundles.push({ members: part, point, side: sideName, trunk, nodeId });
      });
    });
  }

  // 一条线两端都合并时，两根主干加起来不能占满它的跨度，否则中间没有分支的位置。
  const bundleAt = new Map<string, number>();
  bundles.forEach((bundle, index) => bundle.members.forEach(end => bundleAt.set(`${end.edgeId}\n${end.end}`, index)));
  const scales = bundles.map(() => 1);
  for (const [edgeId, route] of routes) {
    const a = bundleAt.get(`${edgeId}\nsource`);
    const b = bundleAt.get(`${edgeId}\ntarget`);
    if (a === undefined || b === undefined) continue;
    const normal = NORMAL[bundles[a]!.side];
    const span = (route.targetX - route.sourceX) * normal.x + (route.targetY - route.sourceY) * normal.y;
    const total = bundles[a]!.trunk + bundles[b]!.trunk;
    if (span <= 0 || total <= span * TRUNK_BOTH_ENDS_SHARE) continue;
    const scale = span * TRUNK_BOTH_ENDS_SHARE / total;
    scales[a] = Math.min(scales[a]!, scale);
    scales[b] = Math.min(scales[b]!, scale);
  }
  bundles.forEach((bundle, index) => {
    if (scales[index] === 1) return;
    bundle.trunk *= scales[index]!;
    const normal = NORMAL[bundle.side];
    const junction = { x: bundle.point.x + normal.x * bundle.trunk, y: bundle.point.y + normal.y * bundle.trunk };
    for (const end of bundle.members) {
      const route = routes.get(end.edgeId)!;
      route[end.end === "source" ? "sourceJunction" : "targetJunction"] = junction;
    }
  });

  // 关系名：合并的线一组只标一次，沿代表连线的实际路径居中。每组要选一条线来标，而一条线只能标一处
  // （两端都合并时它同时属于两组），所以按二分图匹配给每组分一条不同的线。
  const owner = new Map<string, number>(); // 线 → 由它来标的组
  const assign = (bundle: number, seen: Set<string>): boolean => {
    for (const end of bundles[bundle]!.members) {
      if (seen.has(end.edgeId)) continue;
      seen.add(end.edgeId);
      const current = owner.get(end.edgeId);
      if (current === undefined || assign(current, seen)) {
        owner.set(end.edgeId, bundle);
        return true;
      }
    }
    return false;
  };
  bundles.forEach((_, index) => assign(index, new Set()));
  for (const bundle of bundles) {
    const ids = bundle.members.map((end) => end.edgeId);
    for (const end of bundle.members) {
      const route = routes.get(end.edgeId);
      if (route) route[end.end === "source" ? "sourceBundle" : "targetBundle"] = ids;
    }
  }
  for (const [edgeId, route] of routes) {
    if (!route.sourceJunction && !route.targetJunction) continue;
    const group = owner.get(edgeId);
    route.label = group === undefined ? "none" : "trunk";
    if (group === undefined) continue;
    const bundle = bundles[group]!;
    route.labelBundle = bundle.members.map(end => end.edgeId);
    // 用某条线承载文字只是渲染细节，位置由这组共用的主干决定。
    const at = bundle.members.find(end => end.edgeId === edgeId)!.end;
    route.labelTrunk = { start: bundle.point, end: (at === "source" ? route.sourceJunction : route.targetJunction)!, at };
  }

  if (options.avoidObstacles !== false) {
    for (const edge of edges) {
      if (options.obstacleEdges && !options.obstacleEdges.has(edge.id)) continue;
      const route = routes.get(edge.id);
      if (!route) continue;
      const previous = options.previousRoutes?.get(edge.id);
      const previousRevision = previous?.obstacleRevision ?? (previous?.waypoints ? 1 : undefined);
      if (previousRevision !== undefined) route.obstacleRevision = previousRevision;
      if (edge.sourceSide || edge.targetSide) continue;
      const start = route.sourceJunction ?? { x: route.sourceX, y: route.sourceY };
      const end = route.targetJunction ?? { x: route.targetX, y: route.targetY };
      const samples = options.sampleObstaclePath?.(route) ??
        sampleRoutePath(route, options.curvature, 24);
      const obstacles = spatial
        .queryPoints([start, end, ...samples], OBSTACLE_MARGIN * 2)
        .filter(({ id }) => id !== edge.source && id !== edge.target)
        .map(({ box }) => box);
      const blocked = obstacles.some((box) =>
        samples.some((point, i) => i > 0 && segmentHitsBox(samples[i - 1]!, point, box)) ||
        (route.bulge === undefined && segmentHitsBox(start, end, box)),
      );
      if (!blocked) continue;
      const retained = previous?.waypoints
        ? retainObstacleRoute(previous, route, edge, spatial)
        : null;
      if (retained && !options.optimizeRoutes) {
        applyObstacleRoute(route, retained);
        continue;
      }
      obstacleGrid ??= createObstacleGrid(boxes);
      options.onObstacleSearch?.(edge.id);
      let points = obstaclePath(start, end, route.sourceSide, route.targetSide, edge, obstacleGrid);
      let portMargins: ReadonlyMap<string, number> | undefined;
      if (!points) {
        portMargins = narrowPortMargins(route, edge, spatial);
        if (portMargins.size) {
          options.onObstacleSearch?.(edge.id);
          points = obstaclePath(
            start, end, route.sourceSide, route.targetSide, edge,
            createObstacleGrid(boxes, portMargins),
          );
        }
      }
      if (options.previousRoutes) {
        const candidate = points
          ? checkedObstacleRoute(points, route, edge, spatial, undefined, portMargins)
          : null;
        if (retained && (!candidate || !meaningfulObstacleImprovement(retained.waypoints!, candidate.waypoints!))) {
          applyObstacleRoute(route, retained);
          continue;
        }
        if (candidate) {
          candidate.obstacleRevision =
            (previous?.obstacleRevision ?? (previous?.waypoints ? 1 : 0)) + 1;
          if (retained) options.onObstacleOptimization?.(edge.id);
          applyObstacleRoute(route, candidate);
        }
        continue;
      }
      if (points) {
        if (portMargins?.size) {
          const candidate = checkedObstacleRoute(
            points, route, edge, spatial, undefined, portMargins,
          );
          if (candidate) applyObstacleRoute(route, candidate);
          continue;
        }
        const smooth = smoothObstaclePath(points, obstacles);
        applyObstacleRoute(route, { ...route, waypoints: points, smoothPath: smooth.path, smoothSamples: smooth.samples });
      }
    }
  }
  if (!options.skipLabels) placePathLabels(routes, edges, boxes, options);
  return { edges: routes, sides };
}

/** 和搜索中的转弯罚分一致，短小的坐标变化不会触发主动换道。 */
export function obstaclePathCost(points: readonly Point[]): number {
  let cost = 0;
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1]!,
      current = points[i]!;
    cost += Math.abs(current.x - before.x) + Math.abs(current.y - before.y);
    if (i < 2) continue;
    const first = points[i - 2]!;
    const ax = before.x - first.x,
      ay = before.y - first.y;
    const bx = current.x - before.x,
      by = current.y - before.y;
    if (Math.abs(ax * by - ay * bx) > 0.0001 || ax * bx + ay * by < 0) cost += 24;
  }
  return cost;
}

export function meaningfulObstacleImprovement(
  previous: readonly Point[],
  candidate: readonly Point[],
): boolean {
  const oldCost = obstaclePathCost(previous);
  return oldCost - obstaclePathCost(candidate) >= Math.max(24, oldCost * 0.15);
}

const obstacleCores = new WeakMap<EdgeRoute, readonly Point[]>();
const narrowObstacleRoutes = new WeakSet<EdgeRoute>();

function applyObstacleRoute(route: EdgeRoute, candidate: EdgeRoute): void {
  Object.assign(route, candidate);
  delete route.bulge;
  const points = route.waypoints!;
  obstacleCores.set(route, obstacleCores.get(candidate) ?? points.slice(1, -1));
  if (narrowObstacleRoutes.has(candidate)) narrowObstacleRoutes.add(route);
  if (route.label !== "own") return;
  let longest = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= longest) continue;
    longest = length;
    route.labelX = (a.x + b.x) / 2;
    route.labelY = (a.y + b.y) / 2;
  }
}

function reconnectObstacleRoute(
  previous: EdgeRoute,
  current: EdgeRoute,
  core: readonly Point[],
  alignLegs = true,
): Point[] {
  const old = previous.waypoints!;
  const start = current.sourceJunction ?? { x: current.sourceX, y: current.sourceY };
  const end = current.targetJunction ?? { x: current.targetX, y: current.targetY };
  const oldStart = old[0]!,
    oldEnd = old[old.length - 1]!;
  if (
    start.x === oldStart.x &&
    start.y === oldStart.y &&
    end.x === oldEnd.x &&
    end.y === oldEnd.y &&
    previous.sourceSide === current.sourceSide &&
    previous.targetSide === current.targetSide
  )
    return old;
  const escape = (point: Point, side: Side) => ({
    x: point.x + NORMAL[side].x * 16,
    y: point.y + NORMAL[side].y * 16,
  });
  const sourceJoin = alignLegs ? obstacleConnector(start, current.sourceSide, core) : null;
  const targetJoin = alignLegs
    ? obstacleConnector(end, current.targetSide, [...core].reverse())
    : null;
  const first = sourceJoin?.next ?? 0;
  const last = targetJoin ? core.length - 1 - targetJoin.next : core.length - 1;
  const canJoin = first <= last + 1;
  const points = [
    start,
    canJoin && sourceJoin ? sourceJoin.point : escape(start, current.sourceSide),
    ...(canJoin ? core.slice(first, last + 1) : core),
    canJoin && targetJoin ? targetJoin.point : escape(end, current.targetSide),
    end,
  ];
  const unique = points.filter(
    (point, i) => i === 0 || point.x !== points[i - 1]!.x || point.y !== points[i - 1]!.y,
  );
  return unique.filter((point, i) => {
    if (i === 0 || i === unique.length - 1) return true;
    const a = unique[i - 1]!,
      b = unique[i + 1]!;
    return !(
      (a.x === point.x && point.x === b.x && (point.y - a.y) * (b.y - point.y) >= 0) ||
      (a.y === point.y && point.y === b.y && (point.x - a.x) * (b.x - point.x) >= 0)
    );
  });
}

/** 法向射线接上旧走廊的横向腿，裁去端口后方已过时的接入点。 */
function obstacleConnector(
  anchor: Point,
  side: Side,
  core: readonly Point[],
): { point: Point; next: number } | null {
  const normal = NORMAL[side];
  for (let i = 0; i + 1 < core.length; i++) {
    const a = core[i]!,
      b = core[i + 1]!;
    let point: Point;
    if (normal.x && a.x === b.x && a.y !== b.y) point = { x: a.x, y: anchor.y };
    else if (normal.y && a.y === b.y && a.x !== b.x) point = { x: anchor.x, y: a.y };
    else continue;
    const forward = (point.x - anchor.x) * normal.x + (point.y - anchor.y) * normal.y;
    if (forward > 0.0001) return { point, next: i + 1 };
  }
  return null;
}

function obstacleRouteCandidates(
  points: readonly Point[],
  edge: RouteInput,
  spatial: NodeSpatialIndex,
  portMargins?: ReadonlyMap<string, number>,
) {
  return spatial.queryPoints(points, OBSTACLE_MARGIN).map(({ id, box }) => {
    const own = id === edge.source || id === edge.target;
    const margin = Math.min(OBSTACLE_MARGIN, portMargins?.get(id) ?? OBSTACLE_MARGIN);
    return {
      id,
      box: own
        ? box
        : {
            x: box.x - margin,
            y: box.y - margin,
            width: box.width + margin * 2,
            height: box.height + margin * 2,
          },
    };
  });
}

function obstacleRouteClear(
  points: readonly Point[],
  route: EdgeRoute,
  edge: RouteInput,
  spatial: NodeSpatialIndex,
  portMargins?: ReadonlyMap<string, number>,
): boolean {
  if (points.length < 2) return false;
  const first = points[0]!,
    second = points[1]!,
    last = points[points.length - 1]!,
    penultimate = points[points.length - 2]!;
  const sourceNormal = NORMAL[route.sourceSide],
    targetNormal = NORMAL[route.targetSide];
  if (
    (second.x - first.x) * sourceNormal.x + (second.y - first.y) * sourceNormal.y <=
      0.0001 ||
    (penultimate.x - last.x) * targetNormal.x +
      (penultimate.y - last.y) * targetNormal.y <=
      0.0001
  )
    return false;
  const candidates = obstacleRouteCandidates(points, edge, spatial, portMargins);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const minX = Math.min(a.x, b.x),
      maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y),
      maxY = Math.max(a.y, b.y);
    for (const candidate of candidates) {
      if (
        (i === 1 && candidate.id === edge.source) ||
        (i === points.length - 1 && candidate.id === edge.target)
      )
        continue;
      const box = candidate.box;
      if (
        maxX < box.x ||
        minX > box.x + box.width ||
        maxY < box.y ||
        minY > box.y + box.height
      )
        continue;
      if (segmentHitsBox(a, b, box)) return false;
    }
  }
  return true;
}

function withObstacleTrunks(points: readonly Point[], route: EdgeRoute): Point[] {
  const full = [
    { x: route.sourceX, y: route.sourceY },
    ...points,
    { x: route.targetX, y: route.targetY },
  ];
  return full.filter(
    (point, i) => i === 0 || point.x !== full[i - 1]!.x || point.y !== full[i - 1]!.y,
  );
}

/** 在原走廊内舒展过短的出入口，空间不足时保留搜索得到的安全短腿。 */
function easeObstacleEnds(
  points: Point[],
  route: EdgeRoute,
  edge: RouteInput,
  spatial: NodeSpatialIndex,
  portMargins?: ReadonlyMap<string, number>,
): Point[] {
  if (points.length < 4) return points;
  let eased = points;
  for (const atSource of [true, false]) {
    const anchorIndex = atSource ? 0 : eased.length - 1;
    const cornerIndex = atSource ? 1 : eased.length - 2;
    const nextIndex = atSource ? 2 : eased.length - 3;
    const anchor = eased[anchorIndex]!;
    const corner = eased[cornerIndex]!;
    const next = eased[nextIndex]!;
    const normal = NORMAL[atSource ? route.sourceSide : route.targetSide];
    const lead =
      (corner.x - anchor.x) * normal.x + (corner.y - anchor.y) * normal.y;
    const normalLeg = normal.x ? corner.y === anchor.y : corner.x === anchor.x;
    const crossLeg = normal.x ? corner.x === next.x : corner.y === next.y;
    if (!normalLeg || !crossLeg || lead <= 0 || lead >= 64) continue;
    for (const desired of [64, 48, 32]) {
      if (desired <= lead) continue;
      const offset = desired - lead;
      const candidate = [...eased];
      candidate[cornerIndex] = {
        x: corner.x + normal.x * offset,
        y: corner.y + normal.y * offset,
      };
      candidate[nextIndex] = {
        x: next.x + normal.x * offset,
        y: next.y + normal.y * offset,
      };
      const after = eased[nextIndex + (atSource ? 1 : -1)]!;
      const connection = candidate[nextIndex]!;
      if (
        (after.x - connection.x) * (after.x - next.x) +
          (after.y - connection.y) * (after.y - next.y) <=
        0
      )
        continue;
      if (
        obstacleRouteClear(withObstacleTrunks(candidate, route), route, edge, spatial, portMargins)
      ) {
        eased = candidate;
        break;
      }
    }
  }
  return eased;
}

function checkedObstacleRoute(
  points: Point[],
  route: EdgeRoute,
  edge: RouteInput,
  spatial: NodeSpatialIndex,
  previous?: EdgeRoute,
  portMargins?: ReadonlyMap<string, number>,
): EdgeRoute | null {
  if (!obstacleRouteClear(withObstacleTrunks(points, route), route, edge, spatial, portMargins))
    return null;
  if (!previous) points = easeObstacleEnds(points, route, edge, spatial, portMargins);
  if (
    points === previous?.waypoints &&
    previous.smoothPath &&
    previous.smoothSamples &&
    obstacleRouteClear(
      withObstacleTrunks(previous.smoothSamples, route),
      route,
      edge,
      spatial,
      portMargins,
    )
  ) {
    const retained = {
      ...route,
      waypoints: points,
      smoothPath: previous.smoothPath,
      smoothSamples: previous.smoothSamples,
      obstacleRevision: previous.obstacleRevision ?? 1,
    };
    if (portMargins?.size) narrowObstacleRoutes.add(retained);
    return retained;
  }
  const smoothingBoxes = obstacleRouteCandidates(points, edge, spatial, portMargins).map(
    (candidate) => candidate.box,
  );
  const smooth = smoothObstaclePath(points, smoothingBoxes);
  const candidate: EdgeRoute = {
    ...route,
    waypoints: points,
    smoothPath: smooth.path,
    smoothSamples: smooth.samples,
  };
  delete candidate.bulge;
  if (
    !obstacleRouteClear(
      withObstacleTrunks(smooth.samples, candidate),
      candidate,
      edge,
      spatial,
      portMargins,
    )
  ) {
    candidate.smoothPath = points
      .map((point, i) => `${i ? "L" : "M"} ${point.x},${point.y}`)
      .join(" ");
    candidate.smoothSamples = points;
  }
  if (previous) candidate.obstacleRevision = previous.obstacleRevision ?? 1;
  if (portMargins?.size) narrowObstacleRoutes.add(candidate);
  return candidate;
}

function retainObstacleRoute(
  previous: EdgeRoute,
  route: EdgeRoute,
  edge: RouteInput,
  spatial: NodeSpatialIndex,
): EdgeRoute | null {
  if (!previous.waypoints || previous.waypoints.length < 2) return null;
  const core = obstacleCores.get(previous) ?? previous.waypoints.slice(1, -1);
  const portMargins = narrowObstacleRoutes.has(previous)
    ? narrowPortMargins(route, edge, spatial)
    : undefined;
  const points = reconnectObstacleRoute(previous, route, core);
  let retained = checkedObstacleRoute(points, route, edge, spatial, previous, portMargins);
  if (!retained) {
    const fallback = reconnectObstacleRoute(previous, route, core, false);
    if (fallback !== points)
      retained = checkedObstacleRoute(fallback, route, edge, spatial, previous, portMargins);
  }
  if (retained) obstacleCores.set(retained, core);
  return retained;
}

/** 关系名大约占的范围（一般 2～4 个字），用来判断两个标签是否叠在一起。 */
const LABEL_HALF_WIDTH = 34;
const LABEL_HALF_HEIGHT = 11;
/** 包括节点外侧色段和选中描边，关系名与这些装饰也留出间隔。 */
const LABEL_NODE_GAP = 16;

/** 非界面调用的曲线采样；界面通过 samplePath 提供与实际线型完全一致的点。 */
export function sampleRoutePath(route: EdgeRoute, curvature = DEFAULT_CURVATURE, samples = 160): Point[] {
  const start = { x: route.sourceX, y: route.sourceY };
  const end = { x: route.targetX, y: route.targetY };
  const from = route.sourceJunction ?? start;
  const to = route.targetJunction ?? end;
  let points: readonly Point[];
  if (route.smoothSamples) points = route.smoothSamples;
  else if (route.waypoints) points = route.waypoints;
  else {
    let [c1, c2] = bezierControls(from, route.sourceSide, to, route.targetSide, curvature);
    if (route.bulge !== undefined) {
      const horizontal = route.sourceSide === "left" || route.sourceSide === "right";
      const outward = route.sourceSide === "right" || route.sourceSide === "bottom";
      const axis = horizontal ? "x" : "y";
      const reach = outward ? Math.max(route.bulge, from[axis] + 20, to[axis] + 20) : Math.min(route.bulge, from[axis] - 20, to[axis] - 20);
      const control = (8 * reach - from[axis] - to[axis]) / 6;
      c1 = { ...from, [axis]: control }; c2 = { ...to, [axis]: control };
    }
    points = Array.from({ length: samples + 1 }, (_, i) => bezierAt(from, c1, c2, to, i / samples));
  }
  return [start, ...points, end];
}

/**
 * 拖动节点时路由表是冻结的：每一端（连接点、主干）跟着自己的节点平移，公共主干和上面的文字保持完整。
 * 避障路径是按旧位置算的，这里丢掉，松手后重新计算；普通连线的文字退回当前曲线中点。
 */
export function translateFrozenRoute(route: EdgeRoute, source: Point, target: Point): EdgeRoute {
  const shift = (point: Point | undefined, by: Point) => point && { x: point.x + by.x, y: point.y + by.y };
  const { waypoints: _w, smoothPath: _p, smoothSamples: _s, bulge: _b, labelTrunk, labelX, labelY, labelRatio, labelMaxWidth, ...rest } = route;
  const by = labelTrunk?.at === "target" ? target : source;
  return {
    ...rest,
    sourceX: route.sourceX + source.x,
    sourceY: route.sourceY + source.y,
    targetX: route.targetX + target.x,
    targetY: route.targetY + target.y,
    sourceJunction: shift(route.sourceJunction, source),
    targetJunction: shift(route.targetJunction, target),
    ...(labelTrunk && labelX !== undefined && labelY !== undefined
      ? { labelTrunk, labelX: labelX + by.x, labelY: labelY + by.y, labelRatio, labelMaxWidth }
      : {}),
  };
}

/** 关系名只选实际路径上的位置；先保证完整文字与居中，再处理短线的紧凑显示。 */
function placePathLabels(routes: Map<string, EdgeRoute>, edges: readonly RouteInput[], boxes: ReadonlyMap<string, NodeBox>, options: RouteOptions): void {
  const relations = new Map(edges.map(edge => [edge.id, edge.relation]));
  const nodeBoxes = [...boxes.values()];
  const taken: NodeBox[] = [];
  // 合并关系优先占位；另一条关系需要避让时也只能沿它自己的路径移动。
  const labelled = [...routes.entries()].filter(([, route]) => route.label !== "none")
    .sort(([a, ra], [b, rb]) => Number(rb.label === "trunk") - Number(ra.label === "trunk") || a.localeCompare(b));
  for (const [id, route] of labelled) {
    const points = options.samplePath?.(route) ?? sampleRoutePath(route, options.curvature);
    if (!points.length) continue;
    const distances = [0];
    for (let i = 1; i < points.length; i++) distances.push(distances[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
    const length = distances.at(-1)!;
    const trunk = route.labelTrunk;
    // 合并关系只在公共主干上取位，优先主干中点；普通连线沿自己的路径居中。
    const candidates = (trunk
      ? Array.from({ length: 33 }, (_, i) => {
          const t = i / 32;
          const point = { x: trunk.start.x + (trunk.end.x - trunk.start.x) * t, y: trunk.start.y + (trunk.end.y - trunk.start.y) * t };
          const along = Math.hypot(point.x - trunk.start.x, point.y - trunk.start.y);
          const ratio = length ? Math.min(1, along / length) : 0;
          return { point, ratio: trunk.at === "source" ? ratio : 1 - ratio, offset: Math.abs(t - 0.5) };
        })
      : points.map((point, i) => ({ point, ratio: length ? distances[i]! / length : 0.5 }))
          .filter(candidate => candidate.ratio >= 0.05 && candidate.ratio <= 0.95)
          .map(candidate => ({ ...candidate, offset: Math.abs(candidate.ratio - 0.5) }))
    ).sort((a, b) => a.offset - b.offset);
    if (!candidates.length) candidates.push({ point: points[0]!, ratio: 0.5, offset: 0 });
    const text = options.relationLabels?.[relations.get(id) ?? ""];
    const width = text ? [...text].reduce((sum, char) => sum + (/[^\x00-\xff]/.test(char) ? 14 : 8), 0) + 8 : route.label === "trunk" ? 36 : LABEL_HALF_WIDTH * 2;
    const overlap = (point: Point, labelWidth: number, box: NodeBox, gap: number) =>
      Math.max(0, Math.min(point.x + labelWidth / 2, box.x + box.width + gap) - Math.max(point.x - labelWidth / 2, box.x - gap)) *
      Math.max(0, Math.min(point.y + LABEL_HALF_HEIGHT, box.y + box.height + gap) - Math.max(point.y - LABEL_HALF_HEIGHT, box.y - gap));
    const clear = (point: Point, labelWidth: number, gap: number) =>
      nodeBoxes.every(box => overlap(point, labelWidth, box, gap) === 0) && taken.every(box => overlap(point, labelWidth, box, 6) === 0);
    let chosen = candidates.find(candidate => clear(candidate.point, width, LABEL_NODE_GAP)) ?? candidates.find(candidate => clear(candidate.point, width, 8));
    let shownWidth = width;
    if (!chosen) {
      // 横向空间不足时缩短显示宽度，保留完整名称的悬停提示，不把文字移到线外。
      for (const candidate of candidates) {
        let available = width;
        for (const { box, gap } of [...nodeBoxes.map(box => ({ box, gap: 8 })), ...taken.map(box => ({ box, gap: 6 }))]) {
          if (candidate.point.y + LABEL_HALF_HEIGHT <= box.y - gap || candidate.point.y - LABEL_HALF_HEIGHT >= box.y + box.height + gap) continue;
          const distance = Math.max(box.x - candidate.point.x, candidate.point.x - box.x - box.width, 0);
          available = Math.min(available, Math.max(0, (distance - gap) * 2));
        }
        if (available >= 24 && clear(candidate.point, available, 8)) { chosen = candidate; shownWidth = available; break; }
      }
    }
    if (!chosen) {
      // 节点几乎重叠时已没有可容纳文字的空隙，仍保持在线上并选择遮挡最少的位置。
      shownWidth = Math.min(width, 24);
      chosen = candidates.reduce((best, candidate) => {
        const score = (value: typeof candidate) => nodeBoxes.reduce((sum, box) => sum + overlap(value.point, shownWidth, box, 0), 0) +
          taken.reduce((sum, box) => sum + overlap(value.point, shownWidth, box, 0), 0) + value.offset;
        return score(candidate) < score(best) ? candidate : best;
      });
    }
    route.labelX = chosen.point.x; route.labelY = chosen.point.y; route.labelRatio = chosen.ratio;
    route.labelMaxWidth = shownWidth < width ? shownWidth : undefined;
    taken.push({ x: chosen.point.x - shownWidth / 2, y: chosen.point.y - LABEL_HALF_HEIGHT, width: shownWidth, height: LABEL_HALF_HEIGHT * 2 });
  }
}

/**
 * 每一面两端各让出一段，不用圆角和左边的类型色条那一截：色段和连接点都只在中间这段。
 * 画布上的色段用同一个值，连线才能落在自己那一段上。
 */
export const SIDE_INSET = 10;

/** 这一面实际可用的范围：两端让出 SIDE_INSET，太短的边最多让出四分之一。 */
export const sideInset = (length: number) => Math.min(SIDE_INSET, length / 4);

function pointOn(box: NodeBox, side: Side, ratio: number): { x: number; y: number } {
  const along = (length: number) => {
    const inset = sideInset(length);
    return inset + (length - inset * 2) * ratio;
  };
  switch (side) {
    case "top":
      return { x: box.x + along(box.width), y: box.y };
    case "bottom":
      return { x: box.x + along(box.width), y: box.y + box.height };
    case "left":
      return { x: box.x, y: box.y + along(box.height) };
    case "right":
      return { x: box.x + box.width, y: box.y + along(box.height) };
  }
}

interface HeapItem { state: number; cost: number; priority: number }

/** 按 priority 取最小的二叉堆。 */
class CostHeap {
  private items: HeapItem[] = [];
  get size(): number { return this.items.length; }
  push(item: HeapItem): void {
    const items = this.items;
    let i = items.length;
    items.push(item);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]!.priority <= item.priority) break;
      items[i] = items[parent]!;
      i = parent;
    }
    items[i] = item;
  }
  pop(): HeapItem {
    const items = this.items;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= items.length) break;
        if (child + 1 < items.length && items[child + 1]!.priority < items[child]!.priority) child++;
        if (items[child]!.priority >= last.priority) break;
        items[i] = items[child]!;
        i = child;
      }
      items[i] = last;
    }
    return top;
  }
}

interface ObstacleGrid {
  boxes: NodeBox[];
  spatial: NodeSpatialIndex;
}

/** 实体端点仍在节点外时，允许窄口局部少留间隙，其他障碍保持默认余量。 */
function narrowPortMargins(
  route: EdgeRoute,
  edge: RouteInput,
  spatial: NodeSpatialIndex,
): ReadonlyMap<string, number> {
  const ports = [
    { x: route.sourceX, y: route.sourceY },
    route.sourceJunction,
    { x: route.targetX, y: route.targetY },
    route.targetJunction,
  ].filter((point): point is Point => point !== undefined);
  const margins = new Map<string, number>();
  for (const { id, box } of spatial.queryPoints(ports, OBSTACLE_GRID_MARGIN)) {
    if (id === edge.source || id === edge.target) continue;
    let distance = OBSTACLE_GRID_MARGIN;
    for (const port of ports) {
      const dx = Math.max(box.x - port.x, 0, port.x - box.x - box.width);
      const dy = Math.max(box.y - port.y, 0, port.y - box.y - box.height);
      distance = Math.min(distance, Math.max(dx, dy));
    }
    // 接点已在实体内或边界上时，缩间隙无法产生合法的出入口。
    if (distance > 0 && distance < OBSTACLE_GRID_MARGIN)
      margins.set(id, Math.max(0, distance - 1));
  }
  // 合法引出点可能仍在自身的膨胀区里，按该点收小本端网格余量。
  for (const [id, side, start] of [
    [edge.source, route.sourceSide,
      route.sourceJunction ?? { x: route.sourceX, y: route.sourceY }],
    [edge.target, route.targetSide,
      route.targetJunction ?? { x: route.targetX, y: route.targetY }],
  ] as const) {
    const normal = NORMAL[side];
    const preferred = { x: start.x + normal.x * 16, y: start.y + normal.y * 16 };
    const nearby = spatial.queryPoints([start, preferred], OBSTACLE_GRID_MARGIN);
    const own = nearby.find((entry) => entry.id === id)?.box;
    if (!own) continue;
    const obstacles = nearby.map((entry) => {
      const margin = margins.get(entry.id) ?? OBSTACLE_GRID_MARGIN;
      return {
        id: entry.id,
        box: {
          x: entry.box.x - margin,
          y: entry.box.y - margin,
          width: entry.box.width + margin * 2,
          height: entry.box.height + margin * 2,
        },
      };
    });
    const lead = obstacleLeadPoint(start, side, id, obstacles);
    if (!lead) continue;
    const dx = Math.max(own.x - lead.x, 0, lead.x - own.x - own.width);
    const dy = Math.max(own.y - lead.y, 0, lead.y - own.y - own.height);
    const distance = Math.max(dx, dy);
    if (distance > 0 && distance < OBSTACLE_GRID_MARGIN)
      margins.set(id, Math.max(0, distance - 1));
  }
  return margins;
}

/** 同一次路由的避障搜索共用膨胀后的节点和空间索引。 */
function createObstacleGrid(
  boxes: ReadonlyMap<string, NodeBox>,
  portMargins?: ReadonlyMap<string, number>,
): ObstacleGrid {
  const grown = new Map(
    [...boxes].map(([id, box]) => {
      const margin = portMargins?.get(id) ?? OBSTACLE_GRID_MARGIN;
      return [
      id,
      {
        x: box.x - margin,
        y: box.y - margin,
        width: box.width + margin * 2,
        height: box.height + margin * 2,
      },
      ] as const;
    }),
  );
  return { boxes: [...grown.values()], spatial: new NodeSpatialIndex(grown) };
}

/** 邻近节点或主干过长时，尽量使用端口外仍可通行的短引出段。 */
function obstacleLeadPoint(
  start: Point,
  side: Side,
  ownId: string,
  obstacles: readonly IndexedBox[],
): Point | null {
  const normal = NORMAL[side];
  const at = (distance: number) => ({ x: start.x + normal.x * distance, y: start.y + normal.y * distance });
  const preferred = at(16);
  let distance = 16;
  for (const { id, box } of obstacles) {
    if (id === ownId || !segmentHitsBox(start, preferred, box)) continue;
    distance = Math.min(distance, gapTo(start, side, box) - 1);
  }
  if (distance < 0) return null;
  return at(distance);
}

function obstacleLead(
  start: Point,
  side: Side,
  ownId: string,
  spatial: NodeSpatialIndex,
): Point | null {
  const normal = NORMAL[side];
  const preferred = { x: start.x + normal.x * 16, y: start.y + normal.y * 16 };
  const point = obstacleLeadPoint(start, side, ownId, spatial.queryPoints([start, preferred]));
  if (!point) return null;
  return spatial.intersectsSegment(point, point) ? null : point;
}

/** 在节点边界外构造正交网格，以长度和转弯次数寻找最短可通行路径。 */
function obstaclePath(
  start: Point,
  end: Point,
  sourceSide: Side,
  targetSide: Side,
  edge: RouteInput,
  grid: ObstacleGrid,
): Point[] | null {
  const { boxes: grown, spatial } = grid;
  const from = obstacleLead(start, sourceSide, edge.source, spatial);
  const to = obstacleLead(end, targetSide, edge.target, spatial);
  if (!from || !to) return null;
  const xs=[...new Set([from.x,to.x,...grown.flatMap(b=>[b.x-1,b.x+b.width+1])])].sort((a,b)=>a-b);
  const ys=[...new Set([from.y,to.y,...grown.flatMap(b=>[b.y-1,b.y+b.height+1])])].sort((a,b)=>a-b);
  const point=(id:number):Point=>({x:xs[id%xs.length]!,y:ys[Math.floor(id/xs.length)]!});
  const index=(p:Point)=>ys.indexOf(p.y)*xs.length+xs.indexOf(p.x);
  const origin=index(from), target=index(to);
  const distances=new Map<number,number>([[origin*3,0]]), previous=new Map<number,number>();
  const blockedSegments = new Map<number, boolean>();
  // A* 加二叉堆：网格可能上万格，不能每次弹出都整体排序或把全图搜一遍。
  const estimate=(p:Point)=>Math.abs(p.x-to.x)+Math.abs(p.y-to.y);
  const queue=new CostHeap();
  queue.push({state:origin*3,cost:0,priority:estimate(from)});
  let found:number|undefined;
  while(queue.size) {
    const current=queue.pop();
    if(current.cost!==distances.get(current.state)) continue;
    const id=Math.floor(current.state/3), direction=current.state%3;
    if(id===target) {found=current.state;break;}
    const x=id%xs.length,y=Math.floor(id/xs.length), a=point(id);
    const nexts=[x>0?id-1:-1,x+1<xs.length?id+1:-1,y>0?id-xs.length:-1,y+1<ys.length?id+xs.length:-1];
    for(const next of nexts) {
      if(next<0) continue;
      const b=point(next);
      const nextDirection=a.x===b.x?2:1, state=next*3+nextDirection;
      const segmentKey = Math.min(id, next) * 3 + nextDirection;
      let blocked = blockedSegments.get(segmentKey);
      // 线段碰撞已包含终点在节点内的情况，空间索引缩小到邻格附近的障碍。
      if (blocked === undefined) {
        blocked = spatial.intersectsSegment(a, b);
        blockedSegments.set(segmentKey, blocked);
      }
      if (blocked) continue;
      const cost=current.cost+Math.abs(a.x-b.x)+Math.abs(a.y-b.y)+(direction && direction!==nextDirection?24:0);
      if(cost >= (distances.get(state) ?? Infinity)) continue;
      distances.set(state,cost);previous.set(state,current.state);queue.push({state,cost,priority:cost+estimate(b)});
    }
  }
  if(found===undefined) return null;
  const path:Point[]=[];
  for(let state:number|undefined=found;state!==undefined;state=previous.get(state)) path.unshift(point(Math.floor(state/3)));
  const all=[start,...path,end];
  return all.filter((p,i)=>!i || i===all.length-1 || !((all[i-1]!.x===p.x && p.x===all[i+1]!.x)||(all[i-1]!.y===p.y && p.y===all[i+1]!.y)));
}

/** 转弯处使用相切的二次曲线；空间不足时缩小弯曲范围，避免圆滑后切进节点。 */
export function smoothObstaclePath(points: Point[], obstacles: NodeBox[]): { path: string; samples: Point[] } {
  if (!points.length) return {path:"",samples:[]};
  let path=`M ${points[0]!.x},${points[0]!.y}`;
  const samples:Point[]=[points[0]!];
  for(let i=1;i<points.length-1;i++) {
    const a=points[i-1]!, b=points[i]!, c=points[i+1]!;
    const before=Math.hypot(b.x-a.x,b.y-a.y), after=Math.hypot(c.x-b.x,c.y-b.y);
    if(!before || !after) continue;
    let radius=Math.min(80,before/2,after/2);
    let entry:Point, exit:Point, curve:Point[];
    do {
      entry={x:b.x+(a.x-b.x)*radius/before,y:b.y+(a.y-b.y)*radius/before};
      exit={x:b.x+(c.x-b.x)*radius/after,y:b.y+(c.y-b.y)*radius/after};
      curve=Array.from({length:25},(_,j)=>{
        const t=j/24,u=1-t;
        return {x:u*u*entry.x+2*u*t*b.x+t*t*exit.x,y:u*u*entry.y+2*u*t*b.y+t*t*exit.y};
      });
      const blocked=obstacles.some(box=>curve.some((p,j)=>j>0 && segmentHitsBox(curve[j-1]!,p,box)));
      if(!blocked || radius<0.1) break;
      radius/=2;
    } while(true);
    path+=` L ${entry.x},${entry.y} Q ${b.x},${b.y} ${exit.x},${exit.y}`;
    samples.push(...curve);
  }
  const last=points[points.length-1]!;
  path+=` L ${last.x},${last.y}`;samples.push(last);
  return {path,samples};
}
