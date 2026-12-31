import { describe, expect, it } from "vitest";
import {
  NODE_TYPES,
  RELATION_TYPES,
  REVIEW_STATUSES,
  isNodeType,
  isRelationType,
  isReviewStatus,
} from "../../src/domain/vocabulary";

describe("受控词汇", () => {
  it("数量与设计一致", () => {
    // 2026-11-08 按用户要求压缩成五类普通节点，外加文献和证据两个来源类型。
    expect(NODE_TYPES).toHaveLength(7);
    expect(RELATION_TYPES).toHaveLength(10);
    expect(RELATION_TYPES).toContain("derives");
    expect(REVIEW_STATUSES).toHaveLength(5);
  });

  it("拒绝词汇表以外的值", () => {
    expect(isNodeType("Idea")).toBe(true);
    expect(isNodeType("claim")).toBe(false);
    expect(isRelationType("supports")).toBe(true);
    expect(isRelationType("agrees_with")).toBe(false);
    expect(isReviewStatus("verified")).toBe(false);
    expect(isReviewStatus(undefined)).toBe(false);
  });
});
