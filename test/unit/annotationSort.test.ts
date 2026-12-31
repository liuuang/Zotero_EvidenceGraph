import { describe, expect, it } from "vitest";
import { annotationSortIndex } from "../../src/domain/annotationSort";

describe("拖拽选区的 sortIndex", () => {
  it("已有的不改", () => {
    expect(annotationSortIndex("pdf", "00001|000002|00003", { pageIndex: 9 })).toBe("00001|000002|00003");
  });
  it("PDF 选区按页码和高度补齐", () => {
    expect(annotationSortIndex("pdf", undefined, { pageIndex: 12, rects: [[50, 600, 300, 692]] })).toBe("00012|000000|00100");
  });
  it("缺位置也符合 Zotero 的格式", () => {
    expect(annotationSortIndex("pdf", undefined, undefined)).toMatch(/^\d{5}\|\d{6}\|\d{5}$/);
    expect(annotationSortIndex("epub", undefined, undefined)).toMatch(/^\d{5}\|\d{8}$/);
    expect(annotationSortIndex("snapshot", undefined, undefined)).toMatch(/^\d{8}$/);
  });
});
