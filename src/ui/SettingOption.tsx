import type { ReactNode } from "react";
import { DEFAULT_SETTINGS, type WorkbenchSettings } from "../domain/settings";
import { useSettings } from "./settings";
import { t } from "./l10n";
export const SETTING_OPTIONS = [
  { id: "canvas-grid-gap", path: "canvas.gridGap", page: "appearance", title: "settings-canvas-grid-gap" },
  { id: "canvas-grid-size", path: "canvas.gridSize", page: "appearance", title: "settings-canvas-grid-size" },
  { id: "canvas-background-color", path: "canvas.backgroundColor", page: "appearance", title: "settings-canvas-background-color" },
  { id: "canvas-grid-color", path: "canvas.gridColor", page: "appearance", title: "settings-canvas-grid-color" },

  { id: "interface-language", path: "language", page: "advanced", title: "settings-language" },
  { id: "canvas-connection-hit-area", path: "canvas.connectionHitArea", page: "appearance", title: "settings-connection-hit-area" },
  {id:"dev-modified-marks",path:"dev.showModifiedMarks",page:"advanced",title:"settings-dev-modified-marks"},
  {id:"dev-gpu-optimization",path:"dev.gpuOptimization",page:"advanced",title:"settings-dev-gpu-optimization"},
  { id: "canvas-avoid-nodes", path: "canvas.avoidNodes", page: "appearance", title: "settings-canvas-avoid-nodes" },
  { id: "canvas-edge-response", path: "canvas.edgeResponse", page: "appearance", title: "settings-canvas-edge-response" },
  {
    id: "focus-enabled",
    path: "focus.enabled",
    page: "appearance",
    title: "settings-focus-enabled",
  },
  {
    id: "focus-distance",
    path: "focus.fadeDistance",
    page: "appearance",
    title: "settings-focus-distance",
  },
  {
    id: "focus-opacity",
    path: "focus.minOpacity",
    page: "appearance",
    title: "settings-focus-opacity",
  },
  {
    id: "focus-saturation",
    path: "focus.minSaturation",
    page: "appearance",
    title: "settings-focus-saturation",
  },
  {
    id: "focus-brightness",
    path: "focus.minBrightness",
    page: "appearance",
    title: "settings-focus-brightness",
  },
  {
    id: "canvas-labels",
    path: "canvas.edgeLabels",
    page: "appearance",
    title: "settings-canvas-labels",
  },
  {
    id: "canvas-minimap",
    path: "canvas.minimap",
    page: "appearance",
    title: "settings-canvas-minimap",
  },
  {
    id: "canvas-bundle",
    path: "canvas.bundleEdges",
    page: "appearance",
    title: "settings-canvas-bundle",
  },
  {
    id: "canvas-edge-style",
    path: "canvas.edgeStyle",
    page: "appearance",
    title: "settings-canvas-edge-style",
  },
  {
    id: "canvas-curvature",
    path: "canvas.curvature",
    page: "appearance",
    title: "settings-canvas-curvature",
  },
  {
    id: "canvas-edge-width",
    path: "canvas.edgeWidth",
    page: "appearance",
    title: "settings-canvas-edge-width",
  },
  {
    id: "canvas-segment-width",
    path: "canvas.segmentWidth",
    page: "appearance",
    title: "settings-canvas-segment-width",
  },
  {
    id: "canvas-segment-gap",
    path: "canvas.segmentGap",
    page: "appearance",
    title: "settings-canvas-segment-gap",
  },
  {
    id: "canvas-direction",
    path: "canvas.defaultDirection",
    page: "appearance",
    title: "settings-canvas-direction",
  },
  {
    id: "canvas-editor-badge",
    path: "canvas.editorBadge",
    page: "appearance",
    title: "settings-canvas-editor-badge",
  },
  {
    id: "canvas-node-color-style",
    path: "canvas.nodeColorStyle",
    page: "appearance",
    title: "settings-canvas-node-color-style",
  },
  {
    id: "canvas-node-color-width",
    path: "canvas.nodeColorWidth",
    page: "appearance",
    title: "settings-canvas-node-color-width",
  },
  { id: "user-name", path: "user.name", page: "appearance", title: "settings-user-name" },
  { id: "root-type", path: "rootType", page: "usage", title: "settings-root-type" },
  { id: "show-paper-counts", path: "showPaperCounts", page: "usage", title: "settings-show-paper-counts" },
  { id: "inherit-sources", path: "inheritSources", page: "usage", title: "settings-inherit-sources" },
  {
    id: "root-auto-create",
    path: "rootAutoCreate",
    page: "usage",
    title: "settings-root-auto-create",
  },
  {
    id: "dev-show-ids",
    path: "dev.showIds",
    page: "advanced",
    title: "settings-dev-show-ids",
  },
  {
    id: "dev-hide-hints",
    path: "dev.hideHints",
    page: "advanced",
    title: "settings-dev-hide-hints",
  },
  {
    id: "dev-hover-preview",
    path: "dev.hoverPreview",
    page: "nodes",
    title: "settings-dev-hover-preview",
  },
  {
    id: "evidence-mode",
    path: "evidence.mode",
    page: "nodes",
    title: "settings-evidence-mode",
  },
] as const;
function read(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (obj, key) =>
        obj && typeof obj === "object"
          ? (obj as Record<string, unknown>)[key]
          : undefined,
      value,
    );
}
export function SettingOption(props: {
  id: string;
  path?: string;
  children: ReactNode;
  value?: unknown;
  defaultValue?: unknown;
  onReset?: () => void;
}): ReactNode {
  const { settings, update } = useSettings();
  const path = props.path ?? SETTING_OPTIONS.find((x) => x.id === props.id)?.path;
  const defaultValue = props.onReset
    ? props.defaultValue
    : path
      ? read(DEFAULT_SETTINGS, path)
      : undefined;
  const changed =
    (path || props.onReset) &&
    JSON.stringify(
      props.onReset ? props.value : path ? read(settings, path) : undefined,
    ) !== JSON.stringify(defaultValue);
  const reset = () => {
    if (props.onReset) {
      props.onReset();
      return;
    }
    if (!path) return;
    const next = structuredClone(settings);
    let target = next as unknown as Record<string, unknown>;
    const keys = path.split(".");
    const last = keys.pop()!;
    for (const key of keys) target = target[key] as Record<string, unknown>;
    if (defaultValue === undefined) delete target[last];
    else target[last] = structuredClone(defaultValue);
    update(next as WorkbenchSettings);
  };
  return (
    // 改过默认值时只在右边放一个小蓝点，不占行、不让内容跳动；点它恢复默认（悬停有提示）。
      <div data-setting-id={props.id} style={{ position: "relative", paddingRight: 16 }}>
        {changed && settings.dev.showModifiedMarks && (
          <button
            type="button"
            data-testid={`setting-reset-${props.id}`}
            title={`${t("settings-option-modified")} · ${t("settings-option-reset")}`}
            aria-label={t("settings-option-reset")}
            onClick={reset}
            style={{
              position: "absolute",
              top: 4,
              right: 0,
              width: 10,
              height: 10,
              minWidth: 0,
              padding: 0,
              border: "none",
              borderRadius: "50%",
              background: "var(--rg-accent)",
              cursor: "pointer",
            }}
          />
        )}
        {props.children}
      </div>
  );
}
