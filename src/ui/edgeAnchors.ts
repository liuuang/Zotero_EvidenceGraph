import type { NodeBox, Point, Side } from "../domain/edgeRouting";

export interface BorderAnchor {
  side: Side;
  ratio: number;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** 接点只记录所在边和边内比例，节点平移不改变接点身份。 */
export function borderAnchor(point: Point, side: Side, box: NodeBox): BorderAnchor {
  const horizontal = side === "top" || side === "bottom";
  const length = horizontal ? box.width : box.height;
  const position = horizontal ? point.x - box.x : point.y - box.y;
  return { side, ratio: length > 0 ? clamp(position / length) : 0.5 };
}

export function anchorChange(before: BorderAnchor, after: BorderAnchor): string {
  if (before.side !== after.side) return after.side;
  const delta = after.ratio - before.ratio;
  if (Math.abs(delta) < 0.0001) return "";
  return delta > 0 ? "+" : "-";
}

function perimeterPosition(anchor: BorderAnchor, box: NodeBox): number {
  const { width, height } = box;
  switch (anchor.side) {
    case "top":
      return width * anchor.ratio;
    case "right":
      return width + height * anchor.ratio;
    case "bottom":
      return width + height + width * (1 - anchor.ratio);
    case "left":
      return width * 2 + height + height * (1 - anchor.ratio);
  }
}

export function borderDirection(
  before: BorderAnchor,
  after: BorderAnchor,
  box: NodeBox,
): number {
  const perimeter = 2 * (box.width + box.height);
  if (perimeter <= 0 || before.side === after.side) return 0;
  const clockwise =
    (((perimeterPosition(after, box) - perimeterPosition(before, box)) % perimeter) +
      perimeter) %
    perimeter;
  return clockwise <= perimeter / 2 ? 1 : -1;
}

export function borderPoint(anchor: BorderAnchor, box: NodeBox): Point {
  switch (anchor.side) {
    case "top":
      return { x: box.x + box.width * anchor.ratio, y: box.y };
    case "right":
      return { x: box.x + box.width, y: box.y + box.height * anchor.ratio };
    case "bottom":
      return { x: box.x + box.width * anchor.ratio, y: box.y + box.height };
    case "left":
      return { x: box.x, y: box.y + box.height * anchor.ratio };
  }
}

/** 跨面沿矩形周界行走，同边只在该边滑动，整个过程都留在节点边框上。 */
export function interpolateBorderAnchor(
  before: BorderAnchor,
  after: BorderAnchor,
  box: NodeBox,
  progress: number,
  direction: number,
): { point: Point; side: Side } {
  const amount = clamp(progress),
    perimeter = 2 * (box.width + box.height);
  if (before.side === after.side || perimeter <= 0) {
    const anchor = {
      side: after.side,
      ratio: before.ratio + (after.ratio - before.ratio) * amount,
    };
    return { point: borderPoint(anchor, box), side: anchor.side };
  }
  const from = perimeterPosition(before, box),
    to = perimeterPosition(after, box);
  const clockwise = (((to - from) % perimeter) + perimeter) % perimeter;
  const travel = direction >= 0 ? clockwise : clockwise - perimeter;
  const position = (((from + travel * amount) % perimeter) + perimeter) % perimeter;
  const { width, height } = box;
  if (position < width) return { point: { x: box.x + position, y: box.y }, side: "top" };
  if (position < width + height)
    return { point: { x: box.x + width, y: box.y + position - width }, side: "right" };
  if (position < width * 2 + height)
    return {
      point: { x: box.x + width * 2 + height - position, y: box.y + height },
      side: "bottom",
    };
  return { point: { x: box.x, y: box.y + perimeter - position }, side: "left" };
}
