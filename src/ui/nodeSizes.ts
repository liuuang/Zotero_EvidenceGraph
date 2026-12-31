/** 节点尺寸还没测量出来时的估计值，和 .rg-node 的宽度一致。 */
export const DEFAULT_NODE_SIZE = { width: 190, height: 70 };

/**
 * 二维画布量到的节点尺寸。多图层视图没有卡片，用它把圆点放在卡片的几何中心，
 * 这样切到二维时圆点和卡片中心在同一个屏幕位置。
 */
const measured = new Map<string, { width: number; height: number }>();

export function rememberNodeSize(id: string, width: number, height: number): void {
  const old = measured.get(id);
  if (!old || old.width !== width || old.height !== height) measured.set(id, { width, height });
}

export function nodeSize(id: string): { width: number; height: number } {
  return measured.get(id) ?? DEFAULT_NODE_SIZE;
}
