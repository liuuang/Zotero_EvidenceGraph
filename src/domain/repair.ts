import type { Evidence, GraphNode, Operation, PaperKey, PaperLink } from "./model";
import { paperKeyId } from "./model";

interface GraphLike {
  nodes: readonly GraphNode[];
  paperLinks: readonly PaperLink[];
  evidence: readonly Evidence[];
}

/**
 * 把项目里引用旧文献的地方全部改绑到新文献。只在用户确认后调用（PRD 5.3）。
 * keepAnnotation：合并时标注 key 不变，仍然有效（P0-S7）；改绑到别的文献时标注和页码都作废。
 * 附件 key 总是清空：用时重新读取。
 */
export function rebindPaperOps(
  graph: GraphLike,
  from: PaperKey,
  to: PaperKey,
  { keepAnnotation }: { keepAnnotation: boolean },
): Operation[] {
  const fromId = paperKeyId(from);
  if (fromId === paperKeyId(to)) return [];
  const ops: Operation[] = [];
  const target = { library: to.library, itemKey: to.itemKey };

  // 目标文献已关联到同一节点时，保留已有关联，删除旧的，否则会违反唯一约束。
  for (const link of graph.paperLinks) {
    if (paperKeyId(link) !== fromId) continue;
    const exists = graph.paperLinks.some(
      (other) => other.nodeId === link.nodeId && paperKeyId(other) === paperKeyId(to),
    );
    ops.push(
      exists
        ? { kind: "paperLink.delete", id: link.id }
        : { kind: "paperLink.update", id: link.id, patch: target },
    );
  }
  for (const node of graph.nodes) {
    if (node.paperLibrary !== from.library || node.paperItemKey !== from.itemKey) continue;
    ops.push({
      kind: "node.update",
      id: node.id,
      patch: { paperLibrary: to.library, paperItemKey: to.itemKey },
    });
  }
  for (const evidence of graph.evidence) {
    if (evidence.library !== from.library || evidence.itemKey !== from.itemKey) continue;
    ops.push({
      kind: "evidence.update",
      id: evidence.id,
      patch: {
        ...target,
        attachmentKey: null,
        ...(keepAnnotation ? {} : { annotationKey: null, pageIndex: null, pageLabel: null }),
      },
    });
  }
  return ops;
}
