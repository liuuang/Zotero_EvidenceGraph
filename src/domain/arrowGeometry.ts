export interface ArrowPoint {
  x: number;
  y: number;
}

/** 线尾的方向来自实际末端切线。重复采样点不参与方向计算。 */
export function endDirection(points: readonly ArrowPoint[]): ArrowPoint {
  const tip = points[points.length - 1];
  if (!tip) return { x: 0, y: 0 };
  for (let i = points.length - 2; i >= 0; i--) {
    const dx = tip.x - points[i]!.x,
      dy = tip.y - points[i]!.y;
    const length = Math.hypot(dx, dy);
    if (length > 1e-6) return { x: dx / length, y: dy / length };
  }
  return { x: 0, y: 0 };
}

export function arrowTriangle(
  tip: ArrowPoint,
  direction: ArrowPoint,
  length: number,
): ArrowPoint[] {
  const halfWidth = length * 0.55;
  return [
    tip,
    {
      x: tip.x - direction.x * length - direction.y * halfWidth,
      y: tip.y - direction.y * length + direction.x * halfWidth,
    },
    {
      x: tip.x - direction.x * length + direction.y * halfWidth,
      y: tip.y - direction.y * length - direction.x * halfWidth,
    },
  ];
}

export function insetSegment(
  a: ArrowPoint,
  b: ArrowPoint,
  radius: number,
): [ArrowPoint, ArrowPoint] {
  const direction = endDirection([a, b]);
  const inset = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 3);
  return [
    { x: a.x + direction.x * inset, y: a.y + direction.y * inset },
    { x: b.x - direction.x * inset, y: b.y - direction.y * inset },
  ];
}
