import { describe, expect, it } from "vitest";
import { nodeContentUnchanged } from "../../src/ui/canvasDrag";

describe("画布拖动缓存", () => {
  it("节点位置变化但内容和连接面没变时复用 data", () => {
    const data = { title: "结论" };
    const sides = { top: ["supports"] };
    expect(nodeContentUnchanged({ source: { data }, sides }, data, sides)).toBe(true);
    expect(
      nodeContentUnchanged({ source: { data }, sides }, { title: "结论" }, sides),
    ).toBe(false);
    expect(
      nodeContentUnchanged({ source: { data }, sides }, data, {
        bottom: ["contains"],
      }),
    ).toBe(false);
    expect(nodeContentUnchanged(undefined, data, sides)).toBe(false);
  });
});
