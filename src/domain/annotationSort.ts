const pad = (value: number, width: number) =>
  String(Math.max(0, Math.round(value) || 0)).padStart(width, "0");

/** 拿不到页面高度时按 Letter 纸估算，只影响同一页内标注的排序。 */
const ASSUMED_PAGE_HEIGHT = 792;

/**
 * 从阅读器拖出的文字选区没有 sortIndex，而 Zotero 保存高亮时必须有，
 * 格式随附件类型不同。已有的就直接用。
 */
export function annotationSortIndex(
  readerType: string,
  sortIndex: unknown,
  position: { pageIndex?: number; rects?: number[][] } | undefined,
): string {
  if (typeof sortIndex === "string" && sortIndex) return sortIndex;
  if (readerType === "epub") return "00000|00000000";
  if (readerType === "snapshot") return "00000000";
  const top = ASSUMED_PAGE_HEIGHT - (position?.rects?.[0]?.[3] ?? ASSUMED_PAGE_HEIGHT);
  return `${pad(position?.pageIndex ?? 0, 5)}|000000|${pad(top, 5)}`;
}
