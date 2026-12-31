import { describe, expect, it } from "vitest";
import {
  adjacentNodeIds,
  arrowDirectionFromKeys,
  nextAdjacentOnRing,
  nextConnectedNodeInDirection,
  steeringTurn,
} from "../../src/domain/nodeNavigation";

const n = (id: string, x: number, y: number, height = 70) => ({ id, x, y, width: 190, height });

describe("方向键沿连线选节点", () => {
  it("只在直接相连的节点里找，跳过更近但没有连线的节点", () => {
    const nodes = [n("a", 0, 0), n("near", 200, 0), n("linked", 360, 0)];
    expect(
      nextConnectedNodeInDirection(
        nodes,
        "a",
        "ArrowRight",
        new Set(["linked"]),
      ),
    ).toBe("linked");
  });

  it("多个方向都有连线时按按键方向选", () => {
    const nodes = [n("a", 0, 0), n("right", 340, 0), n("down", 0, 200)];
    const connected = new Set(["right", "down"]);
    expect(nextConnectedNodeInDirection(nodes, "a", "ArrowRight", connected)).toBe(
      "right",
    );
    expect(nextConnectedNodeInDirection(nodes, "a", "ArrowDown", connected)).toBe(
      "down",
    );
  });

  it("同一方向有多个邻居时先选最近的，不跳到最右边", () => {
    const nodes = [
      n("a", 0, 0),
      n("near", 170, 40),
      n("far", 600, 0),
    ];
    expect(
      nextConnectedNodeInDirection(
        nodes,
        "a",
        "ArrowRight",
        new Set(["near", "far"]),
      ),
    ).toBe("near");
  });

  it("转向模式在锚点直连邻居中顺逆时针旋转并绕圈", () => {
    const nodes = [
      n("center", 0, 0),
      n("up", 0, -300),
      n("right", 300, 0),
      n("down", 0, 300),
      n("left", -300, 0),
    ];
    const connected = new Set(["up", "right", "down", "left"]);
    expect(nextAdjacentOnRing(nodes, "center", "up", "clockwise", connected)).toBe(
      "right",
    );
    expect(nextAdjacentOnRing(nodes, "center", "up", "counterclockwise", connected)).toBe(
      "left",
    );
    expect(nextAdjacentOnRing(nodes, "center", "left", "clockwise", connected)).toBe(
      "up",
    );
  });

  it("四个首向对应相邻两个旋转方向", () => {
    expect(steeringTurn("ArrowUp", "ArrowLeft")).toBe("counterclockwise");
    expect(steeringTurn("ArrowUp", "ArrowRight")).toBe("clockwise");
    expect(steeringTurn("ArrowRight", "ArrowUp")).toBe("counterclockwise");
    expect(steeringTurn("ArrowRight", "ArrowDown")).toBe("clockwise");
    expect(steeringTurn("ArrowDown", "ArrowRight")).toBe("counterclockwise");
    expect(steeringTurn("ArrowDown", "ArrowLeft")).toBe("clockwise");
    expect(steeringTurn("ArrowLeft", "ArrowDown")).toBe("counterclockwise");
    expect(steeringTurn("ArrowLeft", "ArrowUp")).toBe("clockwise");
    expect(steeringTurn("ArrowUp", "ArrowDown")).toBeNull();
  });


  it("这个方向没有相连节点时停在原地", () => {
    const nodes = [n("a", 0, 0), n("left", -340, 0)];
    expect(
      nextConnectedNodeInDirection(nodes, "a", "ArrowRight", new Set(["left"])),
    ).toBeNull();
  });

  it("相连节点斜得太厉害也不算这个方向", () => {
    const nodes = [n("a", 0, 0), n("far", 100, 900)];
    expect(
      nextConnectedNodeInDirection(nodes, "a", "ArrowRight", new Set(["far"])),
    ).toBeNull();
  });

  it("同时按两个方向键时走斜向", () => {
    const nodes = [
      n("a", 0, 0),
      n("right", 300, 0),
      n("up-right", 300, -300),
      n("down-right", 300, 300),
    ];
    const connected = new Set(["right", "up-right", "down-right"]);
    expect(
      nextConnectedNodeInDirection(nodes, "a", "up-right", connected),
    ).toBe("up-right");
    expect(
      nextConnectedNodeInDirection(nodes, "a", "down-right", connected),
    ).toBe("down-right");
  });

  it.each([
    { name: "上", x: -30, y: -300, primary: "ArrowUp", adjacent: "up-left" },
    { name: "右", x: 300, y: -30, primary: "ArrowRight", adjacent: "up-right" },
    { name: "下", x: 30, y: 300, primary: "ArrowDown", adjacent: "down-right" },
    { name: "左", x: -300, y: 30, primary: "ArrowLeft", adjacent: "down-left" },
  ] as const)("略微偏轴的$name方节点可按主轴和相邻斜向选中", ({ x, y, primary, adjacent }) => {
    const nodes = [n("a", 0, 0), n("target", x, y)];
    const connected = new Set(["target"]);
    expect(
      nextConnectedNodeInDirection(nodes, "a", primary, connected),
    ).toBe("target");
    expect(
      nextConnectedNodeInDirection(nodes, "a", adjacent, connected),
    ).toBe("target");
  });

  it("方向键组合可合成八个方向，相反方向互相抵消", () => {
    expect(arrowDirectionFromKeys(["ArrowUp", "ArrowRight"])).toBe("up-right");
    expect(arrowDirectionFromKeys(["ArrowDown", "ArrowLeft"])).toBe("down-left");
    expect(arrowDirectionFromKeys(["ArrowUp", "ArrowLeft"])).toBe("up-left");
    expect(arrowDirectionFromKeys(["ArrowDown", "ArrowRight"])).toBe("down-right");
    expect(arrowDirectionFromKeys(["ArrowUp", "ArrowDown"])).toBeNull();
    expect(arrowDirectionFromKeys([])).toBeNull();
  });

  it("偏斜 45° 以内的节点按主方向能选中", () => {
    const nodes = [n("a", 0, 0), n("up", -250, -250)];
    expect(nextConnectedNodeInDirection(nodes, "a", "ArrowUp", new Set(["up"]))).toBe("up");
  });

  it("连续移动时只使用当前节点自己的直接连线邻居", () => {
    const nodes = [
      n("center", 0, 0),
      n("right", 400, 0),
      n("anchor-neighbor", 0, -400),
      n("right-neighbor", 300, -250),
    ];
    const edges = [
      { source: "center", target: "right" },
      { source: "center", target: "anchor-neighbor" },
      { source: "right", target: "right-neighbor" },
    ];
    const connected = adjacentNodeIds(edges, "right");
    expect(connected.has("right-neighbor")).toBe(true);
    expect(connected.has("anchor-neighbor")).toBe(false);
    expect(
      nextConnectedNodeInDirection(
        nodes,
        "right",
        "ArrowUp",
        connected,
      ),
    ).toBe("right-neighbor");
  });
});
