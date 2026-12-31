/** 叠加已并入二维画布（和编辑、阅览同一张画布），多图层视图只剩平铺和总览。 */
export type LayerOverviewMode = "space" | "flat";
export interface LayerViewport { x: number; y: number; zoom: number }
export interface LayerViews {
  selected: Record<string, string>;
  viewports: Record<string, LayerViewport>;
  hidden: Record<string, string[]>;
  modes: Record<string, LayerOverviewMode>;
}
export function parseLayerViews(raw: string | null): LayerViews {
  const result: LayerViews = { selected: {}, viewports: {}, hidden: {}, modes: {} };
  try {
    const value = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object") return result;
    for (const [key, id] of Object.entries(value.selected ?? {})) if (typeof id === "string") result.selected[key] = id;
    for (const [key, v] of Object.entries(value.viewports ?? {})) {
      const p = v as LayerViewport;
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.zoom) && p.zoom >= 0.1 && p.zoom <= 4) result.viewports[key] = p;
    }
    for (const [key, ids] of Object.entries(value.hidden ?? {})) if (Array.isArray(ids)) result.hidden[key] = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
    for (const [key, mode] of Object.entries(value.modes ?? {})) if (mode === "space" || mode === "flat") result.modes[key] = mode;
  } catch { /* Invalid view preferences must not affect graph data. */ }
  return result;
}
/** Only explicitly selected layers are visible; the caller supplies the active layer for single selection. */
export function visibleLayerIds(all: readonly string[], picked: readonly string[], hidden: readonly string[]): string[] {
  return all.filter(id => picked.includes(id) && !hidden.includes(id));
}
