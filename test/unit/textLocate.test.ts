import { describe, expect, it } from "vitest";
import { locateInItems, normalizeForSearch } from "../../src/domain/textLocate";

describe("在 PDF 文字里找摘录", () => {
  // pdf.js 按行给出文字块，换行处会断开，标点可能是半角。
  const items = [
    "第二十五条 伦理委员会审查以会议审查为主要审查方式。有下列情形之一的,可实施",
    "快速审查:",
    "(一)对伦理委员会已批准的临床试验方案的较小修正,不影响试验的风险受益比;",
    "(二)尚未纳入受试者,或已完成干预措施的试验项目的年度/定期跟踪审查;",
  ];

  it("忽略空白，全角和半角标点视为相同", () => {
    expect(normalizeForSearch("较小修正， 不影响")).toBe("较小修正,不影响");
  });

  it("PDF 抽出的兼容汉字和常用字视为同一个字", () => {
    // “理”有时抽成 U+F9E4。
    expect(normalizeForSearch("管理文献")).toBe(normalizeForSearch("管理文献"));
  });

  it("找到摘录落在哪几块文字上", () => {
    expect(locateInItems(items, "对伦理委员会已批准的临床试验方案的较小修正，不影响试验的风险受益比；")).toEqual({
      first: 2,
      last: 2,
    });
  });

  it("摘录跨过换行时返回起止两块", () => {
    expect(locateInItems(items, "有下列情形之一的,可实施快速审查:")).toEqual({ first: 0, last: 1 });
  });

  it("找不到或摘录太短时返回 null", () => {
    expect(locateInItems(items, "这句话不在文中出现过的任何地方")).toBeNull();
    expect(locateInItems(items, "审查")).toBeNull();
  });
});
