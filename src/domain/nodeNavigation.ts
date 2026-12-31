export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
export type CompassDirection =
  | "up"
  | "up-right"
  | "right"
  | "down-right"
  | "down"
  | "down-left"
  | "left"
  | "up-left";

export interface NavNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NavEdge {
  source: string;
  target: string;
}

/** 只返回和目标节点直接有一条边的节点，不包含隔着其他节点的同图邻居。 */
export function adjacentNodeIds(
  edges: readonly NavEdge[],
  nodeId: string,
): Set<string> {
  return new Set(
    edges.flatMap((edge) =>
      edge.source === nodeId
        ? [edge.target]
        : edge.target === nodeId
          ? [edge.source]
          : [],
    ),
  );
}

const COMPASS: readonly CompassDirection[] = [
  "right",
  "down-right",
  "down",
  "down-left",
  "left",
  "up-left",
  "up",
  "up-right",
];

const KEY_DIRECTION: Record<ArrowKey, CompassDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const STEER_TURNS: Record<
  ArrowKey,
  Partial<Record<ArrowKey, "clockwise" | "counterclockwise">>
> = {
  ArrowUp: { ArrowLeft: "counterclockwise", ArrowRight: "clockwise" },
  ArrowRight: { ArrowUp: "counterclockwise", ArrowDown: "clockwise" },
  ArrowDown: { ArrowRight: "counterclockwise", ArrowLeft: "clockwise" },
  ArrowLeft: { ArrowDown: "counterclockwise", ArrowUp: "clockwise" },
};

export function steeringTurn(
  initial: ArrowKey,
  key: ArrowKey,
): "clockwise" | "counterclockwise" | null {
  return STEER_TURNS[initial][key] ?? null;
}

const DIRECTION_VECTOR: Record<CompassDirection, { x: number; y: number }> = {
  right: { x: 1, y: 0 },
  "down-right": { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  down: { x: 0, y: 1 },
  "down-left": { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  left: { x: -1, y: 0 },
  "up-left": { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  up: { x: 0, y: -1 },
  "up-right": { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
};

/** 同时按住的方向键合成八向罗盘方向；相反方向互相抵消。 */
export function arrowDirectionFromKeys(
  keys: Iterable<ArrowKey>,
): CompassDirection | null {
  let x = 0;
  let y = 0;
  for (const key of keys) {
    if (key === "ArrowLeft") x -= 1;
    if (key === "ArrowRight") x += 1;
    if (key === "ArrowUp") y -= 1;
    if (key === "ArrowDown") y += 1;
  }
  const index = Math.round(Math.atan2(y, x) / (Math.PI / 4));
  return x === 0 && y === 0 ? null : COMPASS[((index % 8) + 8) % 8]!;
}

const center = (node: NavNode) => ({
  x: node.x + node.width / 2,
  y: node.y + node.height / 2,
});

const compassOf = (dx: number, dy: number): CompassDirection => {
  const index = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  return COMPASS[((index % 8) + 8) % 8]!;
};

/** 按键方向左右各容忍的角度。布局节点的中心线可能明显偏斜。 */
const CONE_HALF_ANGLE = (75 * Math.PI) / 180;

/** 目标落在按键方向的扇形内时返回前进距离、横向偏差和是否命中首选扇区。 */
function directionalScore(
  from: { x: number; y: number },
  to: { x: number; y: number },
  direction: CompassDirection,
): { along: number; across: number; exact: boolean } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const vector = DIRECTION_VECTOR[direction];
  const along = dx * vector.x + dy * vector.y;
  const across = Math.abs(dx * vector.y - dy * vector.x);
  // 每个方向覆盖左右各约 50°，与相邻方向重叠：偏斜 45° 以内的节点一定能按主轴选到。
  if (along <= 0 || across > along * Math.tan(CONE_HALF_ANGLE)) return null;
  return { along, across, exact: compassOf(dx, dy) === direction };
}

/**
 * 编辑和阅览模式的方向键：只在当前节点的直接连线邻居里找，按八向罗盘选最近的。
 * 这个方向上没有相连节点时停在原地，不跳到没有关系的节点。
 */
export function nextConnectedNodeInDirection(
  nodes: readonly NavNode[],
  currentId: string,
  direction: CompassDirection | ArrowKey,
  connected: ReadonlySet<string>,
): string | null {
  if (connected.size === 0) return null;
  const current = nodes.find((node) => node.id === currentId);
  if (!current) return null;
  const from = center(current);
  const wanted = (KEY_DIRECTION as Partial<Record<string, CompassDirection>>)[
    direction
  ] ?? (direction as CompassDirection);
  let best: string | null = null;
  let bestExact = false;
  let bestAlong = Infinity;
  let bestAcross = Infinity;
  for (const node of nodes) {
    if (node.id === currentId || !connected.has(node.id)) continue;
    const score = directionalScore(from, center(node), wanted);
    if (score === null) continue;
    if (bestExact && !score.exact) continue;
    if (
      score.exact !== bestExact ||
      score.along < bestAlong - 0.001 ||
      (Math.abs(score.along - bestAlong) <= 0.001 && score.across < bestAcross)
    ) {
      bestExact = score.exact;
      bestAlong = score.along;
      bestAcross = score.across;
      best = node.id;
    }
  }
  return best;
}

/**
 * 转向模式：围绕锚点，在它的直接连线邻居中顺时针或逆时针前进一步。
 * 首键仍由 nextConnectedNodeInDirection 负责定位。
 */
export function nextAdjacentOnRing(
  nodes: readonly NavNode[],
  anchorId: string,
  currentId: string,
  direction: "clockwise" | "counterclockwise",
  connected: ReadonlySet<string>,
): string | null {
  const anchor = nodes.find((node) => node.id === anchorId);
  if (!anchor) return null;
  const origin = center(anchor);
  const ring = nodes
    .filter((node) => node.id !== anchorId && connected.has(node.id))
    .map((node) => {
      const point = center(node);
      return {
        id: node.id,
        angle: Math.atan2(point.y - origin.y, point.x - origin.x),
        distance: Math.hypot(point.x - origin.x, point.y - origin.y),
      };
    })
    .sort((a, b) => a.angle - b.angle || a.distance - b.distance || a.id.localeCompare(b.id));
  if (ring.length === 0) return null;
  const index = ring.findIndex((node) => node.id === currentId);
  if (index < 0) return null;
  const step = direction === "clockwise" ? 1 : -1;
  return ring[(index + step + ring.length) % ring.length]!.id;
}
