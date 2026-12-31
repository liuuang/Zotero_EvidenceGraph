import { isSourceNodeType, type RelationType } from "./vocabulary";
import { hierarchyRelation } from "./structure";
import { ValidationError, type GraphNode, type GraphEdge, type Operation } from "./model";

/** 改父级只替换指向节点的 contains，不动其他研究关系；整批可撤销。 */
export function reparentOps(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  nodeId: string,
  parentId: string | null,
  relation: RelationType = hierarchyRelation(),
): Operation[] {
  const node = nodes.find((node) => node.id === nodeId);
  const parent = parentId === null ? null : nodes.find((node) => node.id === parentId);
  if (!node || (parentId !== null && !parent))
    throw new ValidationError("error-entity-missing");
  if (parent && parent.projectId !== node.projectId)
    throw new ValidationError("error-cross-project");
  if (isSourceNodeType(node.type) || isSourceNodeType(parent?.type))
    throw new ValidationError("error-hierarchy-source");
  const descendants = new Set([nodeId]);
  const pending = [nodeId];
  while (pending.length) {
    const id = pending.pop()!;
    for (const edge of edges)
      if (
        edge.type === relation &&
        edge.sourceId === id &&
        !descendants.has(edge.targetId)
      ) {
        descendants.add(edge.targetId);
        pending.push(edge.targetId);
      }
  }
  if (parentId !== null && descendants.has(parentId))
    throw new ValidationError("error-hierarchy-cycle");
  const previous = edges.filter(
    (edge) => edge.type === relation && edge.targetId === nodeId,
  );
  if (previous.length === 1 && previous[0]!.sourceId === parentId) return [];
  const ops: Operation[] = previous.map((edge) => ({ kind: "edge.delete", id: edge.id }));
  if (parentId !== null)
    ops.push({
      kind: "edge.create",
      value: {
        projectId: node.projectId,
        sourceId: parentId,
        targetId: nodeId,
        type: relation,
      },
    });
  return ops;
}
