/**
 * 聚焦效果：选中节点后，按关系距离逐级淡化；默认只降低透明度，颜色和亮度不变。
 * 只影响显示。距离不分方向，因为被依赖和依赖别人都算相关。
 */

export interface DimStyle {
  opacity: number;
  saturate: number;
  brightness: number;
}

export interface FocusStrength {
  fadeDistance: number;
  minOpacity: number;
  minSaturation: number;
  minBrightness: number;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** 从焦点到 fadeDistance 级之间线性过渡；更远或不相连的都是最淡的一级。 */
export function dimFor(distance: number | undefined, strength: FocusStrength): DimStyle {
  const progress = distance === undefined ? 1 : Math.min(1, distance / strength.fadeDistance);
  const fade = (floor: number) => round(1 - (1 - floor) * progress);
  return {
    opacity: fade(strength.minOpacity),
    saturate: fade(strength.minSaturation),
    brightness: fade(strength.minBrightness),
  };
}

export const dimFilter = ({ saturate, brightness }: DimStyle): string | undefined =>
  saturate === 1 && brightness === 1 ? undefined : `saturate(${saturate}) brightness(${brightness})`;

/** 从选中的节点出发逐层扩散，返回每个可达节点的最短距离。 */
export function focusDistances(
  links: readonly { source: string; target: string }[],
  focus: readonly string[],
): Map<string, number> {
  const neighbors = new Map<string, string[]>();
  const connect = (from: string, to: string) => {
    const list = neighbors.get(from) ?? [];
    list.push(to);
    neighbors.set(from, list);
  };
  for (const { source, target } of links) {
    connect(source, target);
    connect(target, source);
  }

  const distances = new Map(focus.map((id) => [id, 0]));
  let layer = [...focus];
  while (layer.length > 0) {
    const next: string[] = [];
    for (const id of layer) {
      for (const neighbor of neighbors.get(id) ?? []) {
        if (distances.has(neighbor)) continue;
        distances.set(neighbor, distances.get(id)! + 1);
        next.push(neighbor);
      }
    }
    layer = next;
  }
  return distances;
}

/** 连线属于两端中离焦点更远的那一级，这样远处的线不会比它连着的节点更显眼。 */
export function edgeDistance(
  distances: ReadonlyMap<string, number>,
  source: string,
  target: string,
): number | undefined {
  const a = distances.get(source);
  const b = distances.get(target);
  return a === undefined || b === undefined ? undefined : Math.max(a, b);
}
