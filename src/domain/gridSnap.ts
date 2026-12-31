export interface GridPoint { x: number; y: number }

/** 最近的网格点：画布坐标 (i·间距, j·间距)。 */
export function snapToGridPoint(point: GridPoint, gap: number): GridPoint {
  return { x: Math.round(point.x / gap) * gap, y: Math.round(point.y / gap) * gap };
}

/**
 * 拖动吸附时整组节点要挪多少：让锚点节点的几何中心落在网格点上。
 * 中心也是叠加模式里圆点的位置，所以卡片和圆点吸附到的是同一个点。
 * 多选拖动时全组用同一个位移，相对位置不变。
 */
export function centerSnapOffset(
  anchor: { x: number; y: number; width: number; height: number },
  gap: number,
): GridPoint {
  const center = { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 };
  const snapped = snapToGridPoint(center, gap);
  return { x: snapped.x - center.x, y: snapped.y - center.y };
}

/** 屏幕上网格点太密时隔几个画一个；画出来的点仍然落在网格点上。 */
export function gridStep(gap: number, zoom: number): number {
  let step = gap;
  while (step * zoom < 8) step *= 2;
  return step;
}
