import { describe, expect, it } from "vitest";
import { lastEditors, type BatchRow, type EntryRow } from "../../src/domain/editors";

const batch = (id: number, origin: string, revertedBy: number | null = null): BatchRow => ({
  id,
  origin,
  revertedBy,
});
let seq = 0;
const entry = (batchId: number, entityId: string): EntryRow => ({ seq: ++seq, batchId, entityId });
const byNode = (batches: BatchRow[], entries: EntryRow[]) =>
  Object.fromEntries(lastEditors(batches, entries).map((e) => [e.nodeId, e.editor]));

describe("节点最后是谁改的", () => {
  it("取最后一次修改的来源", () => {
    expect(
      byNode([batch(1, "human"), batch(2, "ai")], [entry(1, "a"), entry(2, "a"), entry(1, "b")]),
    ).toEqual({ a: "ai", b: "human" });
  });

  it("撤销后回到上一次修改的人", () => {
    // 2 是 AI 的修改，被 3 撤销。
    expect(
      byNode(
        [batch(1, "human"), batch(2, "ai", 3), batch(3, "undo")],
        [entry(1, "a"), entry(2, "a"), entry(3, "a")],
      ),
    ).toEqual({ a: "human" });
  });

  it("重做后又算回被重做的那一批", () => {
    // 2 被 3 撤销，3 又被 4（重做）撤销。
    expect(
      byNode(
        [batch(1, "human"), batch(2, "ai", 3), batch(3, "undo", 4), batch(4, "redo")],
        [entry(1, "a"), entry(2, "a"), entry(3, "a"), entry(4, "a")],
      ),
    ).toEqual({ a: "ai" });
  });

  it("再撤销一次又失效", () => {
    expect(
      byNode(
        [
          batch(1, "human"),
          batch(2, "ai", 3),
          batch(3, "undo", 4),
          batch(4, "redo", 5),
          batch(5, "undo"),
        ],
        [entry(1, "a"), entry(2, "a"), entry(3, "a"), entry(4, "a"), entry(5, "a")],
      ),
    ).toEqual({ a: "human" });
  });

  it("导入的数据不知道是谁写的", () => {
    expect(byNode([batch(1, "import")], [entry(1, "a")])).toEqual({});
  });

  it("链条异常时不会死循环", () => {
    expect(byNode([batch(1, "ai", 2), batch(2, "undo", 1)], [entry(1, "a")])).toHaveProperty("a");
  });
});
