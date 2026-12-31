import { Hint } from "./settings";
import { useState, type ReactNode } from "react";
import { isGloballyPierced, layersFor } from "../domain/layers";
import type { ProjectGraph } from "../shared/api";
import { t } from "./l10n";

/** 多图层插件的节点归属管理，不受当前层的可见筛选影响。 */
export function NodeLayerPanel(props: {
  graph: ProjectGraph;
  nodeId: string;
  activeLayerId: string;
  onOpen: (layerId: string) => void;
  onRemove: (layerId: string) => Promise<unknown>;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const layers = layersFor(props.graph).layers.filter((layer) =>
    layer.nodeIds.includes(props.nodeId),
  );
  return (
    <section
      data-testid="node-layer-panel"
      style={{ padding: 12, borderBottom: "1px solid var(--rg-border)" }}
    >
      <h3 style={{ margin: "0 0 8px" }}>
        {t("node-layers-title")} ({layers.length})
      </h3>
      {isGloballyPierced(props.graph, props.nodeId) && (
        <Hint>{t("node-layers-global-note")}</Hint>
      )}
      <ul
        style={{
          listStyle: "none",
          padding: 0,
          margin: 0,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        {layers.map((layer) => (
          <li
            key={layer.id}
            data-testid={`node-layer-${layer.id}`}
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <button
              type="button"
              className="rg-ghost"
              onClick={() => props.onOpen(layer.id)}
              style={{
                flex: 1,
                minWidth: 0,
                textAlign: "left",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {layer.title || t("layer-default")}
              {layer.id === props.activeLayerId ? ` · ${t("node-layers-current")}` : ""}
            </button>
            <button
              type="button"
              data-testid={`node-layer-remove-${layer.id}`}
              disabled={busy || layers.length === 1}
              title={t(
                layers.length === 1 ? "node-layers-last-note" : "node-layers-remove-note",
              )}
              onClick={async () => {
                setBusy(true);
                try {
                  await props.onRemove(layer.id);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("node-layers-remove")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
