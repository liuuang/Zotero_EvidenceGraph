import { useLayoutEffect, useRef, useState } from "react";
import { pointAlongPolyline } from "../domain/edgeRouting";
import { EDGE_TRANSITION_MS } from "./routeMotion";

interface Shape {
  path: string;
  x: number;
  y: number;
  labelRatio?: number;
}
interface Point {
  x: number;
  y: number;
}
const DURATION = EDGE_TRANSITION_MS;
const SAMPLES = 80;

/** 用相同数量的路径采样点过渡，允许直接曲线和多段避障曲线之间平滑切换。 */
function sample(path: string): Point[] {
  const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
  element.setAttribute("d", path);
  const length = element.getTotalLength();
  return Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const p = element.getPointAtLength((length * i) / SAMPLES);
    return { x: p.x, y: p.y };
  });
}

export function useEdgeTransition(
  target: Shape,
  topology: string,
  enabled: boolean,
  duration = DURATION,
): Shape {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  const previousTopology = useRef(topology);
  const until = useRef(0);
  const reducedMotion =
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const changed = previousTopology.current !== topology;
  const animating = enabled && !reducedMotion && until.current > performance.now();
  // 拖动节点时连线形状每个指针事件都会变，但没有切换拓扑。
  // 这种情况直接使用父组件的新路径，避免每条线再 setState 一次。
  const immediate = !enabled || reducedMotion || (!changed && !animating);
  useLayoutEffect(() => {
    const changed = previousTopology.current !== topology;
    previousTopology.current = topology;
    const now = performance.now();
    const publish = (value: Shape) => {
      current.current = value;
      setShown(value);
    };
    if (!enabled || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      until.current = 0;
      current.current = target;
      return;
    }
    if (!changed && until.current <= now) {
      current.current = target;
      return;
    }
    if (changed) until.current = now + duration;
    if (until.current <= now) {
      publish(target);
      return;
    }
    let before: Point[], after: Point[];
    try {
      before = sample(current.current.path);
      after = sample(target.path);
    } catch {
      until.current = 0;
      publish(target);
      return;
    }
    const original = current.current;
    const remaining = until.current - now;
    let frame = 0;
    const tick = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - now) / remaining));
      if (t === 1) {
        until.current = 0;
        publish(target);
        return;
      }
      const progress = 1 - (1 - t) ** 3;
      const first = after[0]!,
        last = after[SAMPLES]!;
      const points = before.map((p, i) => {
        const ratio = i / SAMPLES,
          q = after[i]!;
        // 先补偿两端位移，拖动时线头不会落后于节点连接点。
        const dx =
          (first.x - before[0]!.x) * (1 - ratio) + (last.x - before[SAMPLES]!.x) * ratio;
        const dy =
          (first.y - before[0]!.y) * (1 - ratio) + (last.y - before[SAMPLES]!.y) * ratio;
        return {
          x: (p.x + dx) * (1 - progress) + q.x * progress,
          y: (p.y + dy) * (1 - progress) + q.y * progress,
        };
      });
      const labelRatio = (original.labelRatio ?? 0.5) + ((target.labelRatio ?? 0.5) - (original.labelRatio ?? 0.5)) * progress;
      const label = pointAlongPolyline(points, labelRatio);
      publish({
        path: points.map((p, i) => `${i ? "L" : "M"} ${p.x},${p.y}`).join(" "),
        x: label.x,
        y: label.y,
        labelRatio,
      });
      frame = requestAnimationFrame(tick);
    };
    // 提交新节点位置的同一帧先固定线头，再开始形状过渡。
    tick(now);
    return () => cancelAnimationFrame(frame);
  }, [target.path, target.x, target.y, target.labelRatio, topology, enabled]);
  return immediate ? target : shown;
}
