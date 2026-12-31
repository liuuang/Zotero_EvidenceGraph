import { describe, expect, it, vi } from "vitest";
import {
  RouteMotionController,
  routeMode,
  ROUTE_MODE_DELAY_MS,
  EDGE_TRANSITION_MS,
  type PresentedRoute,
} from "../../src/ui/routeMotion";
import type {
  EdgeRoute,
  NodeBox,
  RouteInput,
  Routing,
} from "../../src/domain/edgeRouting";
import { pointAlongPolyline } from "../../src/domain/edgeRouting";
import {
  borderAnchor,
  borderDirection,
  interpolateBorderAnchor,
} from "../../src/ui/edgeAnchors";

const input: RouteInput = { id: "edge", source: "a", target: "b", relation: "supports" };
const options = {
  dragging: true,
  reducedMotion: false,
  style: "bezier",
  curvature: 0.5,
  delayedMotion: true,
};
const sample = (route: EdgeRoute) =>
  route.waypoints ?? [
    { x: route.sourceX, y: route.sourceY },
    { x: (route.sourceX + route.targetX) / 2, y: route.bulge ?? route.sourceY },
    { x: route.targetX, y: route.targetY },
  ];

function fixture(mode: "direct" | "avoid" | "detour", offset = 0) {
  const boxes = new Map<string, NodeBox>([
    ["a", { x: offset, y: 0, width: 100, height: 50 }],
    ["b", { x: 400, y: 0, width: 100, height: 50 }],
  ]);
  const route: EdgeRoute = {
    sourceX: 100 + offset,
    sourceY: 25,
    targetX: 400,
    targetY: 25,
    sourceSide: "right",
    targetSide: "left",
    label: "own",
  };
  if (mode === "avoid")
    route.waypoints = [
      { x: route.sourceX, y: route.sourceY },
      { x: 250, y: 150 },
      { x: 400, y: 25 },
    ];
  if (mode === "detour") route.bulge = 180;
  const raw: Routing = { edges: new Map([[input.id, route]]), sides: new Map() };
  return { raw, boxes, route };
}

function harness() {
  const sampler = vi.fn(sample),
    controller = new RouteMotionController(sampler);
  const update = (
    mode: "direct" | "avoid" | "detour",
    now: number,
    offset = 0,
    overrides: Partial<typeof options> = {},
    inputs: RouteInput[] = [input],
  ) => {
    const { raw, boxes } = fixture(mode, offset);
    return controller
      .update(raw, inputs, boxes, { ...options, ...overrides, now })
      .edges.get(input.id)! as PresentedRoute;
  };
  return { sampler, controller, update };
}

describe("自动路由模式的稳定窗口与共享过渡", () => {
  it("候选持续150ms才接受，连续坐标更新使用最新端点并保持280ms截止时间", () => {
    const { update, controller } = harness();
    expect(ROUTE_MODE_DELAY_MS).toBe(150);
    expect(EDGE_TRANSITION_MS).toBe(280);
    update("direct", 0);
    expect(routeMode(update("avoid", 10, 10))).toBe("direct");
    expect(controller.nextConfirmationAt).toBe(160);
    expect(controller.needsFrame).toBe(false);
    const waiting = update("avoid", 159, 30);
    expect(routeMode(waiting)).toBe("direct");
    expect(waiting.sourceX).toBe(130);
    expect(waiting.presentation!.points[0]).toEqual({ x: 130, y: 25 });
    const accepted = update("avoid", 160, 40);
    expect(routeMode(accepted)).toBe("avoid");
    expect(controller.nextConfirmationAt).toBeNull();
    expect(controller.needsFrame).toBe(true);
    expect(accepted.presentation).toBeDefined();
    expect(accepted.presentation!.points[0]).toEqual({ x: 140, y: 25 });
    const moving = update("avoid", 300, 50);
    expect(moving.presentation!.points[0]).toEqual({ x: 150, y: 25 });
    expect(moving.presentation!.points).toHaveLength(49);
    expect(update("avoid", 439, 60).presentation).toBeDefined();
    const final = update("avoid", 440, 70);
    expect(final.presentation).toBeUndefined();
    expect(final.sourceX).toBe(170);
    expect(controller.needsFrame).toBe(false);
  });

  it("快速路过后返回原模式会取消候选", () => {
    const { update, controller } = harness();
    update("direct", 0);
    update("avoid", 10);
    expect(routeMode(update("direct", 90))).toBe("direct");
    expect(controller.needsFrame).toBe(false);
    expect(controller.nextConfirmationAt).toBeNull();
    expect(update("direct", 500).presentation).toBeUndefined();
  });

  it("换成另一候选模式重新计时，同一候选的坐标变化不重新计时", () => {
    const { update } = harness();
    update("direct", 0);
    update("avoid", 10);
    expect(routeMode(update("detour", 100))).toBe("direct");
    expect(routeMode(update("detour", 249, 10))).toBe("direct");
    expect(routeMode(update("detour", 250, 20))).toBe("detour");
  });

  it("松手后的模式切换仍完成150ms等待，再过渡280ms", () => {
    const { update } = harness();
    update("direct", 0);
    update("avoid", 10);
    const released = update("avoid", 30, 20, { dragging: false });
    expect(routeMode(released)).toBe("direct");
    expect(released.sourceX).toBe(120);
    expect(routeMode(update("avoid", 159, 30, { dragging: false }))).toBe("direct");
    expect(routeMode(update("avoid", 160, 40, { dragging: false }))).toBe("avoid");
    expect(update("avoid", 439, 50, { dragging: false }).presentation).toBeDefined();
    expect(update("avoid", 440, 60, { dragging: false }).presentation).toBeUndefined();
  });

  const modeSwitches = [
    ["direct", "detour"],
    ["direct", "avoid"],
    ["detour", "direct"],
    ["detour", "avoid"],
    ["avoid", "direct"],
    ["avoid", "detour"],
  ] as const;
  describe.each([true, false])("dragging=%s", (dragging) => {
    it.each(modeSwitches)("%s → %s 统一等待150ms并过渡280ms", (before, after) => {
      const { update, controller } = harness();
      update(before, 0, 0, { dragging });
      expect(routeMode(update(after, 10, 0, { dragging }))).toBe(before);
      expect(routeMode(update(after, 159, 10, { dragging }))).toBe(before);
      const accepted = update(after, 160, 20, { dragging });
      expect(routeMode(accepted)).toBe(after);
      expect(accepted.presentation).toBeDefined();
      expect(update(after, 439, 30, { dragging }).presentation).toBeDefined();
      expect(update(after, 440, 40, { dragging }).presentation).toBeUndefined();
      expect(controller.needsFrame).toBe(false);
    });
  });

  it("过渡中改为另一模式时重新等待150ms，并从当前显示路径过渡280ms", () => {
    const { update } = harness();
    update("direct", 0);
    update("avoid", 10);
    update("avoid", 160);
    expect(routeMode(update("detour", 200))).toBe("avoid");
    const before = update("detour", 349);
    expect(routeMode(before)).toBe("avoid");
    const accepted = update("detour", 350);
    expect(routeMode(accepted)).toBe("detour");
    expect(accepted.presentation!.points).toEqual(before.presentation!.points);
    expect(update("detour", 629).presentation).toBeDefined();
    expect(update("detour", 630).presentation).toBeUndefined();
  });

  it("过渡中短暂出现另一候选后返回，会取消新候选并保留原结束时间", () => {
    const { update, controller } = harness();
    update("direct", 0);
    update("avoid", 10);
    update("avoid", 160);
    update("detour", 200);
    expect(routeMode(update("avoid", 260))).toBe("avoid");
    expect(update("avoid", 439).presentation).toBeDefined();
    expect(update("avoid", 440).presentation).toBeUndefined();
    expect(controller.needsFrame).toBe(false);
  });

  it("减少动态效果仍保留150ms稳定窗口，接受后直接使用目标路径", () => {
    const { update, controller } = harness();
    update("direct", 0, 0, { reducedMotion: true });
    expect(routeMode(update("avoid", 10, 0, { reducedMotion: true }))).toBe("direct");
    const accepted = update("avoid", 160, 0, { reducedMotion: true });
    expect(routeMode(accepted)).toBe("avoid");
    expect(accepted.presentation).toBeUndefined();
    expect(controller.needsFrame).toBe(false);
  });

  it("固定连接面仍可延迟自动避障，主动修改固定面立即响应", () => {
    const { update } = harness();
    const pinned = [{ ...input, sourceSide: "right" as const }];
    update("direct", 0, 0, {}, pinned);
    expect(routeMode(update("avoid", 10, 0, {}, pinned))).toBe("direct");
    expect(routeMode(update("avoid", 160, 0, {}, pinned))).toBe("avoid");
    expect(
      update("direct", 170, 0, {}, [{ ...input, sourceSide: "bottom" }]).presentation,
    ).toBeUndefined();
  });

  it("形变期间保持原始路由不变，移除关系会清理候选和动画", () => {
    const { controller } = harness();
    const direct = fixture("direct"),
      avoid = fixture("avoid");
    const before = JSON.stringify([...avoid.raw.edges]);
    controller.update(direct.raw, [input], direct.boxes, { ...options, now: 0 });
    controller.update(avoid.raw, [input], avoid.boxes, { ...options, now: 10 });
    controller.update(avoid.raw, [input], avoid.boxes, { ...options, now: 160 });
    expect(JSON.stringify([...avoid.raw.edges])).toBe(before);
    controller.update({ edges: new Map(), sides: new Map() }, [], avoid.boxes, {
      ...options,
      now: 170,
    });
    expect(controller.needsFrame).toBe(false);
    const fresh = controller.update(avoid.raw, [input], avoid.boxes, {
      ...options,
      now: 180,
    });
    expect(fresh).toBe(avoid.raw);
  });

  it("尚未测量的零尺寸节点在拖动中使用平移，不产生NaN", () => {
    const { controller } = harness();
    const direct = fixture("direct"),
      avoid = fixture("avoid", 20);
    direct.boxes.set("a", { x: 0, y: 0, width: 0, height: 0 });
    avoid.boxes.set("a", { x: 20, y: 0, width: 0, height: 0 });
    controller.update(direct.raw, [input], direct.boxes, { ...options, now: 0 });
    const shown = controller
      .update(avoid.raw, [input], avoid.boxes, { ...options, now: 10 })
      .edges.get(input.id)! as PresentedRoute;
    expect(shown.sourceX).toBe(120);
    expect(
      shown.presentation!.points.every(
        (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
      ),
    ).toBe(true);
  });

  it("等待候选时节点色段与已显示的连接面一致，接受时一起切换", () => {
    const { controller } = harness();
    const direct = fixture("direct"),
      avoid = fixture("avoid");
    avoid.route.sourceSide = "bottom";
    avoid.route.targetSide = "top";
    avoid.raw.sides = new Map([
      ["a", { bottom: ["supports"] }],
      ["b", { top: ["supports"] }],
    ]);
    controller.update(direct.raw, [input], direct.boxes, { ...options, now: 0 });
    const waiting = controller.update(avoid.raw, [input], avoid.boxes, {
      ...options,
      now: 10,
      reducedMotion: true,
    });
    expect(waiting.sides.get("a")).toEqual({ right: ["supports"] });
    expect(waiting.sides.get("b")).toEqual({ left: ["supports"] });
    const accepted = controller.update(avoid.raw, [input], avoid.boxes, {
      ...options,
      now: 160,
      reducedMotion: true,
    });
    expect(accepted.sides).toBe(avoid.raw.sides);
  });
});

describe("节点边框接点的延迟与沿边滑移", () => {
  const direct = (side: "right" | "bottom", coordinate: number, offset = 0) => {
    const result = fixture("direct", offset);
    result.route.sourceSide = side;
    result.route.sourceX = offset + (side === "right" ? 100 : coordinate);
    result.route.sourceY = side === "right" ? coordinate : 50;
    return result;
  };
  const apply = (
    controller: RouteMotionController,
    value: ReturnType<typeof direct>,
    now: number,
    overrides: Partial<typeof options> = {},
  ) =>
    controller.update(value.raw, [input], value.boxes, { ...options, ...overrides, now });

  it("同direct模式换面先等待，随后接点沿边框移动并使用最新节点位置", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, direct("right", 25), 0);
    apply(controller, direct("bottom", 50, 10), 10);
    const waiting = apply(controller, direct("bottom", 55, 20), 159).edges.get(input.id)!;
    expect(waiting.sourceX).toBe(120);
    expect(waiting.sourceY).toBe(25);
    expect(waiting.sourceSide).toBe("right");
    const accepted = apply(controller, direct("bottom", 60, 30), 160).edges.get(
      input.id,
    )!;
    expect(accepted.sourceX).toBe(130);
    expect(accepted.sourceY).toBe(25);
    const middle = apply(controller, direct("bottom", 65, 40), 240).edges.get(
      input.id,
    )! as PresentedRoute;
    expect(middle.presentation).toBeDefined();
    expect(
      middle.sourceX === 40 ||
        middle.sourceX === 140 ||
        middle.sourceY === 0 ||
        middle.sourceY === 50,
    ).toBe(true);
    expect(middle.presentation!.points[0]).toEqual({
      x: middle.sourceX,
      y: middle.sourceY,
    });
    const final = apply(controller, direct("bottom", 70, 50), 440).edges.get(
      input.id,
    )! as PresentedRoute;
    expect(final.sourceX).toBe(120);
    expect(final.sourceY).toBe(50);
    expect(final.presentation).toBeUndefined();
  });

  it("同边接点连续换位置不会重置150ms或280ms计时", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, direct("right", 25), 0);
    apply(controller, direct("right", 30), 10);
    expect(apply(controller, direct("right", 35), 100).edges.get(input.id)!.sourceY).toBe(
      25,
    );
    expect(apply(controller, direct("right", 40), 160).edges.get(input.id)!.sourceY).toBe(
      25,
    );
    const middle = apply(controller, direct("right", 42), 300).edges.get(input.id)!;
    expect(middle.sourceY).toBeGreaterThan(25);
    expect(middle.sourceY).toBeLessThan(42);
    expect(apply(controller, direct("right", 44), 440).edges.get(input.id)!.sourceY).toBe(
      44,
    );
    expect(controller.needsFrame).toBe(false);
  });

  it("活动期间接点反向从当前显示位置衔接，仍在原deadline收敛", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, direct("right", 22.5), 0);
    apply(controller, direct("right", 47.5), 10);
    apply(controller, direct("right", 47.5), 160);
    const before = apply(controller, direct("right", 47.5), 250).edges.get(input.id)!;
    const reversed = apply(controller, direct("right", 22.5), 251).edges.get(input.id)!;
    expect(reversed.sourceY).toBeCloseTo(before.sourceY, 8);
    const movingBack = apply(controller, direct("right", 22.5), 320).edges.get(input.id)!;
    expect(movingBack.sourceY).toBeLessThan(reversed.sourceY);
    const final = apply(controller, direct("right", 22.5), 440).edges.get(
      input.id,
    )! as PresentedRoute;
    expect(final.sourceY).toBe(22.5);
    expect(final.presentation).toBeUndefined();
  });

  it("只有节点平移或等比例尺寸变化时即时跟随，不创建接点候选", () => {
    const sampler = vi.fn(sample),
      controller = new RouteMotionController(sampler);
    apply(controller, direct("right", 25), 0);
    const moved = direct("right", 25, 40);
    expect(apply(controller, moved, 10)).toBe(moved.raw);
    const resized = direct("right", 50, 40);
    resized.boxes.set("a", { x: 40, y: 0, width: 200, height: 100 });
    resized.route.sourceX = 240;
    expect(apply(controller, resized, 20)).toBe(resized.raw);
    expect(controller.needsFrame).toBe(false);
    expect(sampler).not.toHaveBeenCalled();
  });

  it("切换无延迟方案当次取消等待或过渡，切回后从当前几何重新开始", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, direct("right", 25), 0);
    apply(controller, direct("bottom", 50), 10);
    const immediate = direct("bottom", 60);
    expect(apply(controller, immediate, 50, { delayedMotion: false })).toBe(
      immediate.raw,
    );
    expect(controller.needsFrame).toBe(false);
    expect(apply(controller, immediate, 60)).toBe(immediate.raw);
    apply(controller, direct("right", 25), 70);
    apply(controller, direct("right", 30), 220);
    expect(controller.needsFrame).toBe(true);
    const latest = direct("right", 35);
    expect(apply(controller, latest, 240, { delayedMotion: false })).toBe(latest.raw);
    expect(controller.needsFrame).toBe(false);
  });

  it("减少动态效果保留同边等待，固定连接面的接点分配同样受控", () => {
    const controller = new RouteMotionController(sample),
      pinned = [{ ...input, sourceSide: "right" as const }];
    const update = (position: number, now: number) => {
      const value = direct("right", position);
      return controller
        .update(value.raw, pinned, value.boxes, { ...options, reducedMotion: true, now })
        .edges.get(input.id)! as PresentedRoute;
    };
    update(25, 0);
    expect(update(35, 10).sourceY).toBe(25);
    const final = update(40, 160);
    expect(final.sourceY).toBe(40);
    expect(final.presentation).toBeUndefined();
  });

  it("共享主干的源接点和主干附着位置保持一致", () => {
    const controller = new RouteMotionController(sample);
    const inputs = [input, { ...input, id: "second", target: "c" }];
    const update = (position: number, now: number) => {
      const value = direct("right", position);
      value.boxes.set("c", { x: 400, y: 200, width: 100, height: 50 });
      value.route.sourceBundle = [input.id, "second"];
      value.route.sourceJunction = { x: 120, y: position };
      value.raw.edges.set("second", { ...value.route, targetY: 225 });
      return controller.update(value.raw, inputs, value.boxes, { ...options, now });
    };
    update(25, 0);
    update(35, 10);
    update(40, 160);
    const shown = update(42, 300);
    const first = shown.edges.get(input.id)!,
      second = shown.edges.get("second")!;
    expect(first.sourceX).toBe(second.sourceX);
    expect(first.sourceY).toBe(second.sourceY);
    expect(first.sourceJunction).toEqual(second.sourceJunction);
  });

  it("同侧色段顺序随当前显示接点排序，等待期间保留旧顺序", () => {
    const controller = new RouteMotionController(sample);
    const inputs = [input, { ...input, id: "other", relation: "informs" }];
    const update = (reverse: boolean, now: number) => {
      const value = direct("right", reverse ? 37.5 : 12.5);
      value.raw.edges.set("other", { ...value.route, sourceY: reverse ? 12.5 : 37.5 });
      value.raw.sides.set("a", {
        right: reverse ? ["informs", "supports"] : ["supports", "informs"],
      });
      return controller.update(value.raw, inputs, value.boxes, { ...options, now });
    };
    update(false, 0);
    expect(update(true, 10).sides.get("a")!.right).toEqual(["supports", "informs"]);
    update(true, 160);
    const moved = update(true, 300),
      first = moved.edges.get(input.id)!,
      second = moved.edges.get("other")!;
    expect(moved.sides.get("a")!.right).toEqual(
      first.sourceY < second.sourceY ? ["supports", "informs"] : ["informs", "supports"],
    );
  });
});

describe("稳定避障路径的候选确认", () => {
  function avoid(revision: number | undefined, height: number, offset = 0) {
    const value = fixture("avoid", offset);
    value.route.obstacleRevision = revision;
    value.route.waypoints![1] = { x: 250, y: height };
    return value;
  }

  function apply(
    controller: RouteMotionController,
    value: ReturnType<typeof avoid>,
    now: number,
    overrides: Partial<Parameters<RouteMotionController["update"]>[3]> = {},
  ) {
    return controller
      .update(value.raw, [input], value.boxes, {
        ...options,
        ...overrides,
        now,
      })
      .edges.get(input.id)! as PresentedRoute;
  }

  it("未编号的初始避障路径与revision 1等价，同token小幅形变不创建等待", () => {
    const sampler = vi.fn(sample),
      controller = new RouteMotionController(sampler);
    const initial = avoid(undefined, 150);
    expect(apply(controller, initial, 0)).toBe(initial.route);
    const retained = avoid(1, 151, 10);
    expect(apply(controller, retained, 10)).toBe(retained.route);
    const unnumbered = avoid(undefined, 152, 20);
    expect(apply(controller, unnumbered, 20)).toBe(unnumbered.route);
    expect(controller.needsFrame).toBe(false);
    expect(sampler).not.toHaveBeenCalled();
  });

  it("同avoid换道共享150ms确认与固定280ms过渡，持续几何更新不重置期限", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    expect(apply(controller, avoid(2, -100, 10), 10).obstacleRevision).toBe(1);
    const waiting = apply(controller, avoid(2, -110, 20), 159);
    expect(waiting.obstacleRevision).toBe(1);
    expect(waiting.sourceX).toBe(120);
    const accepted = apply(controller, avoid(2, -120, 30), 160);
    expect(accepted.obstacleRevision).toBe(2);
    expect(accepted.presentation).toBeDefined();
    expect(accepted.presentation!.points[0]).toEqual({ x: 130, y: 25 });
    expect(apply(controller, avoid(2, -130, 40), 439).presentation).toBeDefined();
    const latest = avoid(2, -140, 50);
    expect(apply(controller, latest, 440)).toBe(latest.route);
    expect(controller.needsFrame).toBe(false);
  });

  it("复用同revision已经停稳的150ms，过渡仍从接受当帧开始计满280ms", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    const settledRoutes = new Map([[input.id, { revision: 2, since: 50 }]]);
    const accepted = apply(controller, avoid(2, -100), 200, { settledRoutes });
    expect(accepted.obstacleRevision).toBe(2);
    expect(accepted.presentation).toBeDefined();
    expect(
      apply(controller, avoid(2, -110), 479, { settledRoutes }).presentation,
    ).toBeDefined();
    const latest = avoid(2, -120);
    expect(apply(controller, latest, 480, { settledRoutes })).toBe(latest.route);
    expect(controller.needsFrame).toBe(false);
  });

  it("更换token重置确认，重新选中旧通道的新revision不能借用旧候选期限", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    apply(controller, avoid(2, -100), 10);
    apply(controller, avoid(3, 200), 100);
    const staleSettlement = new Map([[input.id, { revision: 2, since: 10 }]]);
    expect(
      apply(controller, avoid(4, -100), 160, {
        settledRoutes: staleSettlement,
      }).obstacleRevision,
    ).toBe(1);
    expect(
      apply(controller, avoid(4, -110), 309, {
        settledRoutes: staleSettlement,
      }).obstacleRevision,
    ).toBe(1);
    expect(
      apply(controller, avoid(4, -120), 310, {
        settledRoutes: staleSettlement,
      }).obstacleRevision,
    ).toBe(4);
  });

  it("活动换道遇到新token仍确认150ms，从当前显示形状接上新过渡", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    apply(controller, avoid(2, -100), 10);
    apply(controller, avoid(2, -100), 160);
    apply(controller, avoid(2, -100), 220);
    expect(apply(controller, avoid(3, 200), 230).obstacleRevision).toBe(2);
    const before = apply(controller, avoid(3, 200), 379);
    const accepted = apply(controller, avoid(3, 200), 380);
    expect(accepted.obstacleRevision).toBe(3);
    expect(accepted.presentation!.points).toEqual(before.presentation!.points);
    expect(apply(controller, avoid(3, 210), 659).presentation).toBeDefined();
    const latest = avoid(3, 220);
    expect(apply(controller, latest, 660)).toBe(latest.route);
  });

  it("松手不跳过同avoid确认，减少动态仅跳过形变", () => {
    const controller = new RouteMotionController(sample);
    const reduced = { dragging: false, reducedMotion: true };
    apply(controller, avoid(1, 150), 0, reduced);
    expect(apply(controller, avoid(2, -100), 10, reduced).obstacleRevision).toBe(1);
    expect(apply(controller, avoid(2, -110), 159, reduced).obstacleRevision).toBe(1);
    const latest = avoid(2, -120);
    expect(apply(controller, latest, 160, reduced)).toBe(latest.route);
    expect(controller.needsFrame).toBe(false);
  });

  it("即时响应清除同avoid候选和活动形变，切回延迟从当前路径重新计时", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    apply(controller, avoid(2, -100), 10);
    const immediate = avoid(2, -110);
    expect(apply(controller, immediate, 50, { delayedMotion: false })).toBe(
      immediate.route,
    );
    expect(controller.needsFrame).toBe(false);
    expect(apply(controller, immediate, 60)).toBe(immediate.route);
    expect(apply(controller, avoid(3, 200), 70).obstacleRevision).toBe(2);
    apply(controller, avoid(3, 200), 220);
    expect(controller.needsFrame).toBe(true);
    const latest = avoid(4, -120);
    expect(apply(controller, latest, 230, { delayedMotion: false })).toBe(latest.route);
    expect(controller.needsFrame).toBe(false);
  });

  it("停稳记录不能替其他模式候选消耗等待时间", () => {
    const controller = new RouteMotionController(sample);
    apply(controller, avoid(1, 150), 0);
    const value = fixture("direct");
    const overrides = {
      settledRoutes: new Map([[input.id, { revision: 2, since: 0 }]]),
    };
    expect(routeMode(apply(controller, value, 200, overrides))).toBe("avoid");
    expect(routeMode(apply(controller, value, 349, overrides))).toBe("avoid");
    expect(routeMode(apply(controller, value, 350, overrides))).toBe("direct");
  });
});

describe("过渡路径的累计弧长采样", () => {
  it.each([2, 7, 163])("%s个输入点含重复端点时保持原49点位置及尾端方向", (count) => {
    const points = Array.from({ length: count }, (_, i) => ({
      x: 100 + (300 * i) / (count - 1),
      y: 25 + 60 * Math.sin((Math.PI * i) / (count - 1)),
    }));
    points.unshift(points[0]!);
    points.push(points.at(-1)!);
    const total = points.reduce(
      (sum, point, i) =>
        i
          ? sum + Math.hypot(point.x - points[i - 1]!.x, point.y - points[i - 1]!.y)
          : sum,
      0,
    );
    const controller = new RouteMotionController(() => points);
    const initial = fixture("direct"),
      next = fixture("avoid");
    controller.update(initial.raw, [input], initial.boxes, { ...options, now: 0 });
    controller.update(next.raw, [input], next.boxes, { ...options, now: 10 });
    const shown = controller
      .update(next.raw, [input], next.boxes, {
        ...options,
        now: 160,
      })
      .edges.get(input.id)! as PresentedRoute;
    shown.presentation!.points.forEach((point, i) => {
      const ratio = i === 47 ? (total - Math.min(0.01, total / 1000)) / total : i / 48;
      const expected = pointAlongPolyline(points, ratio);
      expect(point.x).toBeCloseTo(expected.x, 8);
      expect(point.y).toBeCloseTo(expected.y, 8);
    });
  });

  it("长路径采样距离计算次数随输入点数线性增长", () => {
    const points = Array.from({ length: 1001 }, (_, i) => ({
      x: 100 + i * 0.3,
      y: 25 + 60 * Math.sin((Math.PI * i) / 1000),
    }));
    const controller = new RouteMotionController(() => points);
    const initial = fixture("direct"),
      next = fixture("avoid");
    controller.update(initial.raw, [input], initial.boxes, { ...options, now: 0 });
    controller.update(next.raw, [input], next.boxes, { ...options, now: 10 });
    const hypot = vi.spyOn(Math, "hypot");
    try {
      controller.update(next.raw, [input], next.boxes, { ...options, now: 160 });
      expect(hypot.mock.calls.length).toBeLessThan(points.length * 4);
    } finally {
      hypot.mockRestore();
    }
  });
});

describe("矩形周界插值", () => {
  const box = { x: 20, y: 30, width: 100, height: 50 };
  it("相对两面取短周界路线，中途接点不穿过节点内部", () => {
    const from = { side: "right" as const, ratio: 0.5 },
      to = { side: "left" as const, ratio: 0.5 };
    const direction = borderDirection(from, to, box);
    for (let i = 0; i <= 100; i++) {
      const { point } = interpolateBorderAnchor(from, to, box, i / 100, direction);
      expect(
        point.x === box.x ||
          point.x === box.x + box.width ||
          point.y === box.y ||
          point.y === box.y + box.height,
      ).toBe(true);
    }
    expect(interpolateBorderAnchor(from, to, box, 0.5, direction).point).toEqual({
      x: 70,
      y: 80,
    });
  });
  it("同一边反向移动始终留在该边，零尺寸矩形仍返回有限坐标", () => {
    const from = borderAnchor({ x: 120, y: 70 }, "right", box),
      to = borderAnchor({ x: 120, y: 40 }, "right", box);
    expect(interpolateBorderAnchor(from, to, box, 0.5, 0).point).toEqual({
      x: 120,
      y: 55,
    });
    const result = interpolateBorderAnchor(
      from,
      { side: "bottom", ratio: 0.5 },
      { x: 0, y: 0, width: 0, height: 0 },
      0.5,
      0,
    );
    expect(result.point).toEqual({ x: 0, y: 0 });
  });
});
