import { useId, type ReactNode } from "react";
import type { WorkbenchSettings } from "../domain/settings";
import { gridStep } from "../domain/gridSnap";
import { useSettings } from "./settings";

export interface GridViewport { x: number; y: number; zoom: number }

/** 五种视图共用的背景外观；空字符串表示跟随主题。 */
export function gridLook(settings: WorkbenchSettings) {
  const { gridGap, gridSize, backgroundColor, gridColor } = settings.canvas;
  return {
    gap: gridGap,
    size: gridSize,
    background: backgroundColor || "var(--rg-bg)",
    color: gridColor || "var(--rg-muted)",
    opacity: gridColor ? 1 : 0.55,
  };
}

/**
 * 网格背景：点的圆心在画布坐标 (i·间距, j·间距) 上，随视口平移缩放。
 * 二维画布和多图层视图用的是同一个组件，所以底色、点色、大小、间距一定一致。
 */
export function GridBackground({ viewport, className }: { viewport: GridViewport; className?: string }): ReactNode {
  const { settings } = useSettings();
  const look = gridLook(settings);
  const id = `rg-grid-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const zoom = viewport.zoom > 0 ? viewport.zoom : 1;
  const step = gridStep(look.gap, zoom) * zoom;
  const radius = Math.max(0.4, (look.size * zoom) / 2);
  const mod = (value: number) => ((value % step) + step) % step;
  return (
    <svg
      className={className}
      data-testid="grid-background"
      data-grid-gap={look.gap}
      data-grid-size={look.size}
      data-grid-color={look.color}
      data-grid-background={look.background}
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: -1, background: look.background }}
    >
      <pattern
        id={id}
        x={mod(viewport.x) - step / 2}
        y={mod(viewport.y) - step / 2}
        width={step}
        height={step}
        patternUnits="userSpaceOnUse"
      >
        <circle cx={step / 2} cy={step / 2} r={radius} fill={look.color} fillOpacity={look.opacity} />
      </pattern>
      <rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
