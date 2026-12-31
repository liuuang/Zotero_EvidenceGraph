import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

/**
 * 跟手的拖动排序：按住一项拖动，它跟着鼠标走，其他项实时让位（带过渡动画），松手落位。
 * 只在同一个列表里排序。移动不到 4 像素算点击，不算拖动。
 * onMove(moving, target, after)：把 moving 放到 target 前面（after 为 true 时后面）。
 */
export function useSortable(
  ids: readonly string[],
  onMove: (moving: string, target: string, after: boolean) => void,
) {
  const els = useRef(new Map<string, HTMLElement>());
  const start = useRef<{ id: string; y: number; rects: Map<string, DOMRect>; pointer: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; dy: number; to: number } | null>(null);
  const moved = useRef(false);

  const order = () => ids.filter((id) => els.current.has(id));

  const targetIndex = (id: string, dy: number, rects: Map<string, DOMRect>) => {
    const list = order();
    const own = rects.get(id)!;
    const center = own.top + own.height / 2 + dy;
    let to = 0;
    for (const other of list) {
      if (other === id) continue;
      const r = rects.get(other)!;
      if (center > r.top + r.height / 2) to++;
    }
    return to;
  };

  const bind = (id: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) els.current.set(id, el);
      else els.current.delete(id);
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const rects = new Map(order().map((x) => [x, els.current.get(x)!.getBoundingClientRect()]));
      start.current = { id, y: event.clientY, rects, pointer: event.pointerId };
      moved.current = false;
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!s || s.id !== id) return;
      const dy = event.clientY - s.y;
      if (!moved.current) {
        if (Math.abs(dy) < 4) return;
        moved.current = true;
        event.currentTarget.setPointerCapture(s.pointer);
      }
      setDrag({ id, dy, to: targetIndex(id, dy, s.rects) });
    },
    onPointerUp: () => {
      const s = start.current;
      start.current = null;
      if (!s || !moved.current || !drag) {
        setDrag(null);
        return;
      }
      const list = order();
      const from = list.indexOf(s.id);
      const rest = list.filter((x) => x !== s.id);
      const to = drag.to;
      setDrag(null);
      if (to === from) return;
      // 放到第 to 个位置：等于放在 rest[to] 前面，或最后一个的后面。
      const last = rest[rest.length - 1];
      const before = rest[to];
      if (before !== undefined) onMove(s.id, before, false);
      else if (last !== undefined) onMove(s.id, last, true);
    },
    onPointerCancel: () => {
      start.current = null;
      setDrag(null);
    },
    /** 拖完松手时浏览器还会派发一次 click，吞掉它，免得被当成点击。 */
    onClickCapture: (event: { stopPropagation: () => void; preventDefault: () => void }) => {
      if (moved.current) {
        moved.current = false;
        event.stopPropagation();
        event.preventDefault();
      }
    },
  });

  /** 每一项的位移：被拖的跟手，其他的让出位置。 */
  const style = (id: string): CSSProperties => {
    const s = start.current;
    if (!drag || !s) return {};
    if (id === drag.id)
      return {
        transform: `translateY(${drag.dy}px)`,
        transition: "none",
        position: "relative",
        zIndex: 2,
        boxShadow: "0 4px 12px rgba(0,0,0,.35)",
        cursor: "grabbing",
      };
    const list = order();
    const from = list.indexOf(drag.id);
    const i = list.indexOf(id);
    const h = (s.rects.get(drag.id)?.height ?? 0) + gapOf(s.rects, list);
    let shift = 0;
    if (from < drag.to && i > from && i <= drag.to) shift = -h;
    if (from > drag.to && i >= drag.to && i < from) shift = h;
    return { transform: `translateY(${shift}px)`, transition: "transform 150ms ease" };
  };

  return { bind, style, dragging: drag?.id ?? null };
}

/** 相邻两项之间的空隙，让位时一起算上。 */
function gapOf(rects: Map<string, DOMRect>, list: string[]): number {
  const a = list[0] === undefined ? undefined : rects.get(list[0]);
  const b = list[1] === undefined ? undefined : rects.get(list[1]);
  return a && b ? Math.max(0, b.top - a.bottom) : 0;
}
