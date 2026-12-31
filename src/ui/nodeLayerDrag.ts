/** 目录节点的原生拖放载荷，与图层排序载荷分开。 */
export const NODE_LAYER_DRAG = "application/x-researchgraph-layer-nodes";
export interface NodeLayerDrag {
  projectId: string;
  nodeIds: string[];
}
export function readNodeLayerDrag(
  transfer: Pick<DataTransfer, "getData">,
  projectId: string,
  liveIds: readonly string[],
): string[] {
  try {
    const value: unknown = JSON.parse(transfer.getData(NODE_LAYER_DRAG));
    if (!value || typeof value !== "object") return [];
    const data = value as NodeLayerDrag;
    if (
      data.projectId !== projectId ||
      !Array.isArray(data.nodeIds) ||
      !data.nodeIds.length ||
      data.nodeIds.some((id) => typeof id !== "string" || !liveIds.includes(id))
    )
      return [];
    return [...new Set(data.nodeIds)];
  } catch {
    return [];
  }
}
