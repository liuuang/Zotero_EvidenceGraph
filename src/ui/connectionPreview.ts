export interface PreviewBox {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface PreviewPoint {
  x: number;
  y: number;
}
/** Intersect the center-to-pointer ray with the visible node boundary. */
export function previewBoundary(
  box: PreviewBox,
  point: PreviewPoint,
): PreviewPoint | null {
  const cx = box.left + box.width / 2,
    cy = box.top + box.height / 2,
    dx = point.x - cx,
    dy = point.y - cy;
  if (
    box.width <= 0 ||
    box.height <= 0 ||
    (Math.abs(dx) <= box.width / 2 && Math.abs(dy) <= box.height / 2)
  )
    return null;
  const factor = Math.min(
    dx === 0 ? Infinity : box.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : box.height / 2 / Math.abs(dy),
  );
  return { x: cx + dx * factor, y: cy + dy * factor };
}

export function nearestPreviewTarget(
  boxes: readonly (PreviewBox & { id: string })[],
  sourceId: string,
  point: PreviewPoint,
  radius = 28,
) {
  let best: (PreviewBox & { id: string }) | null = null,
    bestDistance = Infinity;
  for (const box of boxes) {
    if (box.id === sourceId) continue;
    const dx = Math.max(box.left - point.x, 0, point.x - box.left - box.width),
      dy = Math.max(box.top - point.y, 0, point.y - box.top - box.height);
    const distance = Math.hypot(dx, dy);
    if (distance <= radius && distance < bestDistance) {
      best = box;
      bestDistance = distance;
    }
  }
  return best;
}
