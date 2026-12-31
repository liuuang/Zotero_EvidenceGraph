import type { EdgeAnchor, Side } from "./edgeRouting";
import type { GraphNode, Operation } from "./model";
import { ValidationError } from "./model";
import type { RelationType } from "./vocabulary";

const isEvidence = (node: GraphNode) => node.type === "EvidenceRecord" && !!node.evidenceId;
const isPaper = (node: GraphNode) => node.type === "Paper" && !!node.paperItemKey;

/** 来源关联的实际方向和拖动方向可以不同，界面与写入共用这里的端点规则。 */
export function connectionEndpoints(source: GraphNode, target: GraphNode) {
  const sourceIsReference = isEvidence(source) || isPaper(source);
  const targetIsReference = isEvidence(target) || isPaper(target);
  return !sourceIsReference && targetIsReference
    ? { source: target, target: source }
    : { source, target };
}

/**
 * 拖线时用到的连接面，转成要保存的固定设置。证据和文献无论从哪一端拖出都在关系的起点，
 * 所以反着拖时要把两端对调，否则会固定到错误的面。
 */
export function anchorForConnection(
  op: Operation,
  createdId: string,
  dragStart: GraphNode,
  sides: { start: Side | null; end: Side | null },
): EdgeAnchor | null {
  if (!sides.start && !sides.end) return null;
  const straight: Pick<EdgeAnchor, "sourceSide" | "targetSide"> = {
    sourceSide: sides.start,
    targetSide: sides.end,
  };
  const reversed: Pick<EdgeAnchor, "sourceSide" | "targetSide"> = {
    sourceSide: sides.end,
    targetSide: sides.start,
  };
  switch (op.kind) {
    case "edge.create":
      return { edgeKey: `edge:${createdId}`, ...straight };
    case "paperLink.create":
      return {
        edgeKey: `paperLink:${createdId}`,
        ...(op.value.nodeId === dragStart.id ? reversed : straight),
      };
    case "evidenceLink.create":
      return {
        edgeKey: `evidenceLink:${createdId}`,
        ...(op.value.nodeId === dragStart.id ? reversed : straight),
      };
    default:
      return null;
  }
}

/**
 * 把画布上的一次连线转成 Operation。
 * 开发规划第 3 节：证据与节点的关系只存 EvidenceLink，文献与节点的关系只存 PaperLink，
 * Edge 只连接非证据节点。画布上的这两种连线都是派生的。
 */
export function connectionToOperation(
  source: GraphNode,
  target: GraphNode,
  relation: RelationType,
  rationale = "",
): Operation {
  if (source.id === target.id) throw new ValidationError("error-self-loop");
  if (source.projectId !== target.projectId) {
    throw new ValidationError("error-cross-project");
  }
  // 证据的来源文献由 evidence 自身决定，cites 连线是派生的。
  if ((isEvidence(source) && isPaper(target)) || (isPaper(source) && isEvidence(target))) {
    throw new ValidationError("error-evidence-paper-derived");
  }
  if ((isEvidence(source) && isEvidence(target)) || (isPaper(source) && isPaper(target))) {
    throw new ValidationError("error-source-to-source");
  }

  // 无论从哪一端拖出，来源都在关系的起点。
  const endpoints = connectionEndpoints(source, target);
  const evidence = isEvidence(endpoints.source) ? endpoints.source : null;
  if (evidence) {
    const node = endpoints.target;
    return {
      kind: "evidenceLink.create",
      value: {
        projectId: node.projectId,
        evidenceId: evidence.evidenceId!,
        nodeId: node.id,
        relation,
        rationale,
      },
    };
  }
  const paper = isPaper(endpoints.source) ? endpoints.source : null;
  if (paper) {
    const node = endpoints.target;
    return {
      kind: "paperLink.create",
      value: {
        projectId: node.projectId,
        nodeId: node.id,
        library: paper.paperLibrary!,
        itemKey: paper.paperItemKey!,
        relation,
        rationale,
      },
    };
  }
  if (relation === "cites") throw new ValidationError("error-cites-derived");
  return {
    kind: "edge.create",
    value: {
      projectId: source.projectId,
      sourceId: source.id,
      targetId: target.id,
      type: relation,
      rationale,
    },
  };
}
