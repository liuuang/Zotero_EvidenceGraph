import { decodeLayers, layersFor } from "./layers";
import type { ProjectGraph } from "../services/GraphRepository";
import { sourceTypeEnabled } from "./nodeTypes";
import { pluginNodeTypes } from "./plugins";
import { ValidationError, type Operation } from "./model";
import type { WorkbenchSettings } from "./settings";
import { isCustomNodeType } from "./vocabulary";
export function assertEnabledCreation(
  settings: WorkbenchSettings,
  ops: readonly Operation[],
): void {
  for (const op of ops) {
    const type =
      op.kind === "evidence.create" || op.kind === "evidenceLink.create"
        ? "EvidenceRecord"
        : op.kind === "paperLink.create"
          ? "Paper"
          : op.kind === "node.create"
            ? op.value.type
            : op.kind === "node.update"
              ? op.patch.type
              : null;
    if (
      type &&
      (!sourceTypeEnabled(settings, type) ||
        settings.nodeTypes.removed.includes(type as never) ||
        // 自定义类型删除后定义不再存在；旧节点仍可显示，但不能新建或改成该类型。
        (isCustomNodeType(type) &&
          !settings.nodeTypes.custom.some((def) => def.id === type) &&
          !pluginNodeTypes(settings, true).some((def) => def.id === type)) ||
        // 插件带来的类型：插件关掉时不能新建。
        (pluginNodeTypes(settings, true).some((def) => def.id === type) &&
          !pluginNodeTypes(settings, false).some((def) => def.id === type)))
    )
      throw new ValidationError("error-type-disabled");
  }
}

export function assertEnabledLayerSharing(settings:WorkbenchSettings,graph:ProjectGraph|null,ops:readonly Operation[]):void {
  if(!graph)return;
  const before=layersFor(graph);
  for(const op of ops){
    if(op.kind!=="project.update"||op.id!==graph.project.id||typeof op.patch.layers!=="string")continue;
    const after=decodeLayers(op.patch.layers);if(!after)continue;
    for(const layer of after.layers){
      const previous=before.layers.find(l=>l.id===layer.id);
      for(const id of layer.nodeIds){
        if(previous?.nodeIds.includes(id))continue;
        const node=graph.nodes.find(n=>n.id===id);
        // Removing a layer transfers its existing references; it creates no new use.
        if(node && before.layers.some(l=>l.nodeIds.includes(id)&&!after.layers.some(a=>a.id===l.id)))continue;
        if(node)assertEnabledCreation(settings,[{kind:"node.create",value:node}]);
      }
    }
  }
}
