/** 工作台面板尺寸：只是当前电脑上的显示偏好，存在 Zotero 偏好设置里，读不到时用默认布局。 */

export type PanelKey = "left" | "right" | "projects" | "toolbar";
export type PanelSizes = Partial<Record<PanelKey, number>>;

const LIMITS: Record<PanelKey, { min: number; max: number }> = {
  left: { min: 140, max: 700 },
  right: { min: 220, max: 900 },
  projects: { min: 60, max: 800 },
  toolbar: { min: 36, max: 400 },
};

/** 左右面板拖到边缘附近时完全折叠；离开折叠区后再恢复可用的最小宽度。 */
const COLLAPSE_DISTANCE = 80;

export const clampPanel = (key: PanelKey, value: number): number => {
  const { min, max } = LIMITS[key];
  const rounded = Math.round(value);
  if (
    (key === "left" || key === "right") &&
    rounded <= COLLAPSE_DISTANCE
  ) {
    return 0;
  }
  return Math.round(Math.min(max, Math.max(min, rounded)));
};

/** 存储的内容可能损坏或来自旧版本，只接受认识的键和有效数字。 */
export function parsePanelSizes(text: string | null): PanelSizes {
  if (!text) return {};
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return {};
  }
  if (!stored || typeof stored !== "object") return {};
  const sizes: PanelSizes = {};
  for (const key of Object.keys(LIMITS) as PanelKey[]) {
    const value = (stored as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isFinite(value)) sizes[key] = clampPanel(key, value);
  }
  return sizes;
}

/**
 * 转成 CSS 变量。宽度再用百分比封顶，窗口变小时中间的画布不会被挤没；
 * 高度的上限写在 workbench.css 里。
 */
export function panelStyleVars(sizes: PanelSizes): Record<string, string> {
  const vars: Record<string, string> = {};
  if (sizes.left !== undefined) vars["--rg-left"] = `min(${sizes.left}px, 40%)`;
  if (sizes.right !== undefined) vars["--rg-right"] = `min(${sizes.right}px, 40%)`;
  if (sizes.projects !== undefined) vars["--rg-projects-height"] = `${sizes.projects}px`;
  if (sizes.toolbar !== undefined) vars["--rg-toolbar-height"] = `${sizes.toolbar}px`;
  return vars;
}
