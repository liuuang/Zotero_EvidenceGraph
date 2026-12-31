import {featureOn} from "../domain/features";
import { previewBoundary, nearestPreviewTarget } from "./connectionPreview";
import { edgeGeometry } from "./edgeGeometry";
import { useSettings } from "./settings";
import type { Side } from "../domain/edgeRouting";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "./l10n";
type Point = { x: number; y: number };
export function CanvasTools({
  children,
  quick,
  slots,
  onConnect,
  onCreate,
  onToggle,
  onCancel,
}: {
  children: ReactNode;
  quick: boolean;
  slots: 2 | 4 | 8;
  onConnect: (a: string, b: string) => void;
  onCreate: (point: Point) => void;
  onToggle?: () => void;
  onCancel: () => void;
}) {
  const { settings } = useSettings();
  const [preview, setPreview] = useState<{
    start: Point;
    end: Point;
    sourceSide: Side;
    targetSide: Side;
    targetId: string | null;
    bars: { a: Point; b: Point }[];
  } | null>(null);
  const [ring, setRing] = useState<{ origin: Point; sector: number } | null>(null);
  const gesture = useRef<{ origin: Point; active: boolean; sector: number } | null>(null);
  const down = useRef<string | null>(null);
  const suppress = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const nodeAt = (target: EventTarget | null) =>
    (target as HTMLElement)?.closest?.<HTMLElement>(".react-flow__node")?.dataset.id ??
    null;
  const boxes = () =>
    Array.from(
      host.current?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [],
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: el.dataset.id!,
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
      };
    });
  const getTarget = (point: Point, bounds = boxes()) =>
    nearestPreviewTarget(bounds, down.current ?? "", point);
  const updatePreview = (point: Point) => {
    const bounds = boxes();
    const box = bounds.find((box) => box.id === down.current);
    if (!box) {
      setPreview(null);
      return;
    }
    const target = getTarget(point, bounds);
    const aim = target
      ? { x: target.left + target.width / 2, y: target.top + target.height / 2 }
      : point;
    const hit = previewBoundary(box, aim);
    if (!hit) {
      setPreview(null);
      return;
    }
    const side: Side =
      Math.abs(hit.x - box.left) < 0.1
        ? "left"
        : Math.abs(hit.x - box.left - box.width) < 0.1
          ? "right"
          : Math.abs(hit.y - box.top) < 0.1
            ? "top"
            : "bottom";
    const opposite: Record<Side, Side> = {
      left: "right",
      right: "left",
      top: "bottom",
      bottom: "top",
    };
    const targetSide = opposite[side];
    const anchor = (b: typeof box, s: Side): Point => ({
      x:
        s === "left"
          ? b.left - 7
          : s === "right"
            ? b.left + b.width + 7
            : b.left + b.width / 2,
      y:
        s === "top"
          ? b.top - 7
          : s === "bottom"
            ? b.top + b.height + 7
            : b.top + b.height / 2,
    });
    const bar = (b: typeof box, s: Side) => {
      const p = anchor(b, s);
      return s === "left" || s === "right"
        ? { a: { x: p.x, y: b.top + 8 }, b: { x: p.x, y: b.top + b.height - 8 } }
        : { a: { x: b.left + 8, y: p.y }, b: { x: b.left + b.width - 8, y: p.y } };
    };
    setPreview({
      start: anchor(box, side),
      end: target ? anchor(target, targetSide) : point,
      sourceSide: side,
      targetSide,
      targetId: target?.id ?? null,
      bars: [bar(box, side), ...(target ? [bar(target, targetSide)] : [])],
    });
  };
  // Coalesce high-frequency pointer events and measure node bounds once per frame.
  const pendingPoint = useRef<Point | null>(null);
  const previewFrame = useRef<number | null>(null);
  const cancelPreviewFrame = () => {
    if (previewFrame.current !== null) cancelAnimationFrame(previewFrame.current);
    previewFrame.current = null;
    pendingPoint.current = null;
  };
  const schedulePreview = (point: Point) => {
    pendingPoint.current = point;
    if (previewFrame.current !== null) return;
    previewFrame.current = requestAnimationFrame(() => {
      previewFrame.current = null;
      const latest = pendingPoint.current;
      pendingPoint.current = null;
      if (down.current && latest) updatePreview(latest);
    });
  };
  useEffect(() => cancelPreviewFrame, []);
  useEffect(()=>{if(!featureOn(settings,"mouse-gestures")){gesture.current=null;suppress.current=false;setRing(null);}},[settings]);
  const sector = (dx: number, dy: number) =>
    Math.round(Math.atan2(dy, dx) / ((Math.PI * 2) / slots) + slots) % slots;
  useEffect(() => {
    cancelPreviewFrame();
    setPreview(null);
    down.current = null;
  }, [quick]);
  useEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cancelPreviewFrame();
        down.current = null;
        gesture.current = null;
        setRing(null);
        setPreview(null);
        onCancel();
      }
    };
    const blur = () => {
      gesture.current = null;
      setRing(null);
      down.current = null;
      setPreview(null);
    };
    const releaseOutside = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) {
        gesture.current = null;
        down.current = null;
        setPreview(null);
        setRing(null);
      }
    };
    window.addEventListener("pointerup", releaseOutside);
    window.addEventListener("keydown", cancel);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointerup", releaseOutside);
      window.removeEventListener("keydown", cancel);
      window.removeEventListener("blur", blur);
    };
  }, [onCancel]);
  return (
    <div
      ref={host}
      data-testid="canvas-tools"
      className={quick ? "rg-quick-connect" : undefined}
      onMouseDownCapture={(e) => {
        if (
          quick &&
          e.button === 0 &&
          !e.ctrlKey &&
          nodeAt(e.target) &&
          !(e.target as HTMLElement).closest("input,textarea,select,button")
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      style={{ height: "100%", width: "100%", position: "relative" }}
      onPointerDownCapture={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select,button")) return;
        if (e.button === 2 && featureOn(settings,"mouse-gestures")) {
          gesture.current = {
            origin: { x: e.clientX, y: e.clientY },
            active: false,
            sector: -1,
          };
          suppress.current = false;
          return;
        }
        if (quick && e.button === 0 && !e.ctrlKey) {
          const id = nodeAt(e.target);
          if (id) {
            e.preventDefault();
            e.stopPropagation();
            down.current = id;
            schedulePreview({ x: e.clientX, y: e.clientY });
          }
        }
      }}
      onPointerMoveCapture={(e) => {
        if (quick && down.current && e.buttons & 1) {
          e.preventDefault();
          e.stopPropagation();
          schedulePreview({ x: e.clientX, y: e.clientY });
          return;
        }
        const g = gesture.current;
        if (!g || !(e.buttons & 2)) return;
        const dx = e.clientX - g.origin.x,
          dy = e.clientY - g.origin.y;
        if (Math.hypot(dx, dy) > 18) g.active = true;
        if (g.active) {
          e.preventDefault();
          e.stopPropagation();
          g.sector = Math.hypot(dx, dy) < 18 ? -1 : sector(dx, dy);
          suppress.current = true;
          setRing(previous => previous?.origin === g.origin && previous.sector === g.sector ? previous : { origin: g.origin, sector: g.sector });
        }
      }}
      onPointerUpCapture={(e) => {
        if (e.button === 2) {
          const g = gesture.current;
          gesture.current = null;
          setRing(null);
          if (g?.active) {
            e.preventDefault();
            e.stopPropagation();
            suppress.current = true;
            if (g.sector === 0) onToggle?.();
            else if (g.sector === slots / 2) onCreate(g.origin);
          }
          return;
        }
        if (quick && down.current) {
          e.preventDefault();
          e.stopPropagation();
          cancelPreviewFrame();
          const start = down.current;
          const end = getTarget({ x: e.clientX, y: e.clientY })?.id ?? nodeAt(e.target);
          down.current = null;
          if (end && end !== start) {
            onConnect(start, end);
            setPreview(null);
          }
          setPreview(null);
        }
      }}
      onPointerCancel={() => {
        cancelPreviewFrame();
        gesture.current = null;
        down.current = null;
        setPreview(null);
        setRing(null);
      }}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select,button")) return;
        if (quick && nodeAt(e.target) && !e.ctrlKey) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onContextMenuCapture={(e) => {
        if (suppress.current || gesture.current?.active) {
          e.preventDefault();
          e.stopPropagation();
          suppress.current = false;
        }
      }}
    >
      <style>{`.rg-quick-connect .rg-handle {visibility:hidden !important;pointer-events:none !important;}`}</style>
      {children}
      {quick && preview && (
        <svg
          data-testid="quick-connect-preview"
          data-target-id={preview.targetId ?? ""}
          style={{
            position: "fixed",
            inset: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 9,
          }}
        >
          {preview.bars.map((bar, i) => (
            <line
              key={i}
              x1={bar.a.x}
              y1={bar.a.y}
              x2={bar.b.x}
              y2={bar.b.y}
              stroke="#9ca3af"
              strokeWidth="4"
              strokeLinecap="round"
            />
          ))}
          <path
            data-testid="quick-connect-path"
            d={
              edgeGeometry(
                {
                  sourceX: preview.start.x,
                  sourceY: preview.start.y,
                  targetX: preview.end.x,
                  targetY: preview.end.y,
                  sourceSide: preview.sourceSide,
                  targetSide: preview.targetSide,
                  label: "own",
                },
                settings.canvas.edgeStyle,
                settings.canvas.curvature,
              ).path
            }
            fill="none"
            stroke="#9ca3af"
            strokeWidth="2"
          />
        </svg>
      )}

      {quick && (
        <div
          data-testid="quick-connect-hint"
          style={{
            position: "absolute",
            top: 42,
            left: 12,
            pointerEvents: "none",
            padding: 6,
            background: "var(--rg-surface)",
            color: "var(--rg-text)",
            zIndex: 8,
          }}
        >
          {t("quick-connect-start")}
        </div>
      )}
      {ring && (
        <div
          data-testid="gesture-ring"
          style={{
            position: "fixed",
            left: ring.origin.x - 110,
            top: ring.origin.y - 110,
            width: 220,
            height: 220,
            zIndex: 10000,
            pointerEvents: "none",
          }}
        >
          <svg width="220" height="220" viewBox="-110 -110 220 220">
            {Array.from({ length: slots }, (_, i) => {
              const step = (2 * Math.PI) / slots,
                a = i * step - step / 2,
                b = a + step,
                r = 104;
              return (
                <path
                  key={i}
                  d={`M0 0 L${Math.cos(a) * r} ${Math.sin(a) * r} A${r} ${r} 0 ${step > Math.PI ? 1 : 0} 1 ${Math.cos(b) * r} ${Math.sin(b) * r} Z`}
                  fill={
                    ring.sector === i && ((i === 0 && onToggle) || i === slots / 2)
                      ? "var(--rg-accent)"
                      : "var(--rg-surface)"
                  }
                  stroke="var(--rg-border)"
                />
              );
            })}
            <text x="58" y="4" textAnchor="middle" fill={onToggle ? "var(--rg-text)" : "var(--rg-muted)"} fontSize="12">
              {t("quick-connect")}
            </text>
            <text x="-58" y="4" textAnchor="middle" fill="var(--rg-text)" fontSize="12">
              {t("ctx-new-node")}
            </text>
            <circle r="16" fill="var(--rg-surface)" stroke="var(--rg-border)" />
          </svg>
        </div>
      )}
    </div>
  );
}
