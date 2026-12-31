import type { ReactNode } from "react";
import { routeEdges, type NodeBox } from "../domain/edgeRouting";
import { edgeGeometry, sampleEdgePath } from "./edgeGeometry";
import { t } from "./l10n";
import { typeColorStyle, useSettings } from "./settings";

const SAMPLE_STYLE = {
  position: "sticky",
  top: 0,
  zIndex: 1,
  display: "flex",
  justifyContent: "center",
  padding: "8px 0",
  background: "var(--rg-surface)",
  borderBottom: "1px solid var(--rg-border)",
} as const;

const BOX = { width: 120, height: 44 };
/** 外观页的节点示例使用固定预览色，不跟任何真实节点类型的颜色和显示开关绑定。 */
export const SAMPLE_NODE_COLOR = "var(--rg-accent)";
const SAMPLE_EDGE_COLOR = "var(--rg-accent)";
const SAMPLE_RELATION_COLORS = {
  supports: "#59a14f",
  contradicts: "#e15759",
} as const;
const BOXES = new Map<string, NodeBox>([
  ["a", { x: 0, y: 0, ...BOX }],
  ["b", { x: 0, y: 96, ...BOX }],
  ["t", { x: 320, y: 48, ...BOX }],
]);
const EDGES = [
  { id: "at", source: "a", target: "t", relation: "supports" },
  { id: "bt", source: "b", target: "t", relation: "supports" },
];

/** 连线设置的实时示例：和画布用同一套走线和画线代码，调什么这里就变什么。 */
export function EdgeSample(): ReactNode {
  const { settings } = useSettings();
  const { edgeStyle, curvature, edgeWidth, edgeLabels, bundleEdges } = settings.canvas;
  const label = t("settings-edge-sample-label");
  const color = SAMPLE_EDGE_COLOR;
  const routes = routeEdges(EDGES, BOXES, {
    bundle: bundleEdges,
    curvature,
    avoidObstacles: false,
    relationLabels: { supports: label },
    samplePath: (route) => sampleEdgePath(edgeGeometry(route, edgeStyle, curvature).path),
  }).edges;
  return (
    <div style={SAMPLE_STYLE} data-testid="edge-sample">
      <svg viewBox="-4 -4 448 148" width="100%" style={{ maxWidth: 448 }} role="img" aria-label={t("settings-group-edges")}>
        <defs>
          <marker id="rg-sample-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill={color} />
          </marker>
        </defs>
        {[...BOXES.values()].map((box) => (
          <rect key={`${box.x},${box.y}`} {...box} rx="5" fill="var(--rg-surface-2, transparent)" stroke="var(--rg-border)" />
        ))}
        {EDGES.map((edge) => (
          <path
            key={edge.id}
            d={edgeGeometry(routes.get(edge.id)!, edgeStyle, curvature).path}
            fill="none"
            stroke={color}
            strokeWidth={edgeWidth}
            markerEnd="url(#rg-sample-arrow)"
          />
        ))}
        {edgeLabels &&
          EDGES.map((edge) => {
            const route = routes.get(edge.id)!;
            if (route.label === "none" || route.labelX === undefined || route.labelY === undefined) return null;
            return (
              <text
                key={edge.id}
                x={route.labelX}
                y={route.labelY}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="13"
                fill="currentColor"
                stroke="var(--rg-surface)"
                strokeWidth="6"
                paintOrder="stroke"
              >
                {label}
              </text>
            );
          })}
      </svg>
    </div>
  );
}

/** 节点设置的实时示例：固定的预览节点，只跟随外观设置。 */
export function NodeSample(): ReactNode {
  const { settings, userName } = useSettings();
  const { segmentWidth, segmentGap, editorBadge } = settings.canvas;
  const offset = -(segmentGap + segmentWidth + 1);
  const segment = (side: "left" | "right", relation: "supports" | "contradicts") => (
    <span
      style={{
        position: "absolute",
        top: 10,
        bottom: 10,
        [side]: offset,
        width: segmentWidth,
        borderRadius: segmentWidth,
        background: SAMPLE_RELATION_COLORS[relation],
      }}
    />
  );
  return (
    <div style={SAMPLE_STYLE} data-testid="node-sample">
      <div
        className="rg-node rg-sample-node"
        style={{ ...typeColorStyle(SAMPLE_NODE_COLOR), position: "relative" }}
      >
        {segment("left", "supports")}
        {segment("right", "contradicts")}
        <div className="rg-node-kicker">
          <span>{t("settings-node-sample-type")}</span>
          {editorBadge === "editor" && <span>{userName || t("editor-you")}</span>}
        </div>
        <div className="rg-node-title">{t("settings-node-sample-title")}</div>
      </div>
    </div>
  );
}
