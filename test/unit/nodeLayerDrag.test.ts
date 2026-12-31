import { expect, it } from "vitest";
import { NODE_LAYER_DRAG, readNodeLayerDrag } from "../../src/ui/nodeLayerDrag";

const transfer = (value: unknown) => ({
  getData: (type: string) => (type === NODE_LAYER_DRAG ? JSON.stringify(value) : ""),
});
it("目录拖层保留多选节点并去重", () => {
  expect(
    readNodeLayerDrag(transfer({ projectId: "p", nodeIds: ["a", "b", "a"] }), "p", [
      "a",
      "b",
    ]),
  ).toEqual(["a", "b"]);
});
it("拒绝其他项目、失效节点和非节点拖放载荷", () => {
  expect(
    readNodeLayerDrag(transfer({ projectId: "other", nodeIds: ["a"] }), "p", ["a"]),
  ).toEqual([]);
  expect(
    readNodeLayerDrag(transfer({ projectId: "p", nodeIds: ["missing"] }), "p", ["a"]),
  ).toEqual([]);
  expect(
    readNodeLayerDrag(transfer({ projectId: "p", nodeIds: [] }), "p", ["a"]),
  ).toEqual([]);
  expect(readNodeLayerDrag({ getData: () => "not-json" }, "p", ["a"])).toEqual([]);
});
