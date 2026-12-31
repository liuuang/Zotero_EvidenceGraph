import { describe, expect, it } from "vitest";
import {
  EMPTY_DIRECTORY,
  addFolder,
  addSeparator,
  directoryRows,
  moveEntry,
  moveToFolder,
  parseDirectory,
  removeEntry,
  toggleFolder,
  toggleNode,
} from "../../src/domain/directory";

const nodes = ["q", "rq1", "rq2", "c", "t"].map((id) => ({ id }));
const contains = [
  { source: "q", target: "rq1" },
  { source: "q", target: "rq2" },
  { source: "rq1", target: "c" },
];
const summary = (rows: ReturnType<typeof directoryRows>) =>
  rows.map((r) => (r.kind === "node" ? `${"  ".repeat(r.depth)}${r.id}` : `[${r.kind}:${r.id}]`));

describe("图谱目录", () => {
  it("按包含关系排成树，没有上级的在顶层", () => {
    expect(summary(directoryRows(EMPTY_DIRECTORY, nodes, contains))).toEqual([
      "q",
      "  rq1",
      "    c",
      "  rq2",
      "t",
    ]);
  });

  it("收起节点后不显示它的子节点", () => {
    const rows = directoryRows(toggleNode(EMPTY_DIRECTORY, "rq1"), nodes, contains);
    expect(summary(rows)).toEqual(["q", "  rq1", "  rq2", "t"]);
    expect(rows[1]).toMatchObject({ hasChildren: true, collapsed: true });
  });

  it("成环的包含关系不会死循环", () => {
    const loop = [...contains, { source: "c", target: "q" }];
    expect(summary(directoryRows(EMPTY_DIRECTORY, nodes, loop))).toHaveLength(5);
  });

  it("文件夹和分隔线：节点放进文件夹后从原来的位置拿出来", () => {
    let layout = addFolder(EMPTY_DIRECTORY, "f1", "待办", null);
    layout = moveToFolder(layout, "t", "f1");
    layout = moveToFolder(layout, "rq2", "f1");
    layout = addSeparator(layout, "s1", "f1");
    expect(summary(directoryRows(layout, nodes, contains))).toEqual([
      "[folder:f1]",
      "  t",
      "  rq2",
      "[separator:s1]",
      "q",
      "  rq1",
      "    c",
    ]);
    // 收起文件夹。
    expect(summary(directoryRows(toggleFolder(layout, "f1"), nodes, contains))).toEqual([
      "[folder:f1]",
      "[separator:s1]",
      "q",
      "  rq1",
      "    c",
    ]);
    // 删掉文件夹，节点回到顶层原来文件夹的位置；rq2 回到 q 下面。
    expect(summary(directoryRows(removeEntry(layout, "f1"), nodes, contains))).toEqual([
      "t",
      "[separator:s1]",
      "q",
      "  rq1",
      "    c",
      "  rq2",
    ]);
  });

  it("移出文件夹、上下移动", () => {
    let layout = moveToFolder(addFolder(EMPTY_DIRECTORY, "f1", "x", null), "t", "f1");
    layout = moveToFolder(layout, "t", null);
    expect(summary(directoryRows(layout, nodes, contains))[0]).toBe("[folder:f1]");
    expect(summary(directoryRows(layout, nodes, contains))[1]).toBe("t");
    layout = moveEntry(layout, "t", -1);
    expect(summary(directoryRows(layout, nodes, contains))[0]).toBe("t");
  });

  it("删除的节点从布局里消失，读坏数据时不出错", () => {
    const layout = moveToFolder(addFolder(EMPTY_DIRECTORY, "f1", "x", null), "gone", "f1");
    expect(summary(directoryRows(layout, nodes, contains))).toContain("[folder:f1]");
    expect(parseDirectory(null)).toEqual(EMPTY_DIRECTORY);
    expect(parseDirectory({ entries: [{ kind: "folder", id: "f", members: [1, "a"] }, 3] })).toEqual({
      entries: [{ kind: "folder", id: "f", name: "", collapsed: false, members: ["a"] }],
      collapsed: [],
    });
  });
});
