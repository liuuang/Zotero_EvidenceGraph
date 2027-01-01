import { editionLocale } from "./language";
import { linearLayout } from "./layout";
import type { LayoutPosition, Operation, PaperKey } from "./model";
import type { RelationType } from "./vocabulary";

/** 随插件附带的操作教程；文献由适配层导入真实 PDF。 */
function exampleText(chinese: string, english: string): string {
  return editionLocale === "en-US" ? english : chinese;
}

export const EXAMPLE_TITLE = exampleText("默认项目", "Getting started");
export const EXAMPLE_PAPER_TITLE = exampleText("ResearchGraph 设计说明", "EvidenceGraph Design Guide");

interface ExampleNode {
  ref: string;
  type: string;
  title: string;
  body?: string;
}

const NODES: ExampleNode[] = [
  {
    ref: "Q",
    type: "Question",
    title: exampleText("研究问题：怎样把研究思路整理成一条主线？", "Research question: How can we put our reasoning in a clear order?"),
    body: exampleText("这是整张图的主线起点。\n默认示例只保留一条简单路径：问题 → 想法 → 行动。来源放在主线旁边。", "Start here. This example follows a simple path: question → idea → action. Sources sit alongside the main path."),
  },
  {
    ref: "I",
    type: "Idea",
    title: exampleText("想法：把研究阶段排成一条主线，能更容易发现空缺", "Idea: Ordering the steps in our reasoning makes gaps easier to spot"),
    body: exampleText("先用一句判断回答研究问题。\n灵感、假设、主张、结论和决策都放在这一类里。", "Answer the research question in one sentence. Use ideas for hypotheses, claims, conclusions, and decisions."),
  },
  {
    ref: "M",
    type: "Method",
    title: exampleText("行动：为自己的问题建立一条主线", "Action: Outline the steps for your own question"),
    body: exampleText("把自己的问题、想法和行动连成一条线。\n只放一条证据，先让示例保持清楚。", "Link your question, idea, and action. Add one piece of evidence to keep this first graph easy to read."),
  },
];
const EDGES: [string, RelationType, string, string?][] = [
  ["Q", "contains", "I"],
  ["Q", "contains", "M"],
  ["Q", "derives", "I"],
  ["I", "derives", "M"],
];
const EVIDENCE = [
  {
    ref: "E1",
    node: "I",
    pageIndex: 0,
    quote: exampleText("把核心推理排成一条主线，再把论证与来源放到两侧，可以同时保持阅读顺序和细节。", "Arrange the main argument in a single path and place evidence and sources alongside it."),
    finding: exampleText("主线让想法和证据有明确归属", "A clear path shows which evidence supports each idea"),
  },
];

/**
 * 建教程项目的一批操作。paper 由宿主导入随附 PDF 后传入；无来源时传 null：
 * 这时不建文献和证据节点，改加一个任务说明怎么自己补上。
 */
export function exampleOps(
  newId: () => string,
  paper: (PaperKey & { title: string; attachmentKey?: string }) | null,
): { projectId: string; ops: Operation[] } {
  const projectId = newId();
  const ids = new Map<string, string>();
  const id = (ref: string) => ids.get(ref) ?? ids.set(ref, newId()).get(ref)!;
  const ops: Operation[] = [
    {
      kind: "project.create",
      value: {
        id: projectId,
        title: EXAMPLE_TITLE,
        description:
          exampleText("用一条简单主线体验问题、想法和行动；证据与文献只保留一条清楚的关联。", "Follow a simple path from question to idea to action, with one reference and a piece of evidence."),
      },
    },
  ];
  for (const node of NODES) {
    ops.push({
      kind: "node.create",
      value: {
        id: id(node.ref),
        projectId,
        type: node.type as never,
        title: node.title,
        body: node.body ?? "",
      },
    });
  }
  for (const [source, relation, target, rationale] of EDGES) {
    ops.push({
      kind: "edge.create",
      value: {
        projectId,
        sourceId: id(source),
        targetId: id(target),
        type: relation,
        rationale: rationale ?? "",
      },
    });
  }

  if (!paper) {
    ops.push({
      kind: "node.create",
      value: {
        id: id("HELP"),
        projectId,
        type: "Method",
        title: exampleText("补上“文献”和“证据”两种节点", "Add reference and evidence nodes"),
        body: exampleText(
          `这两种节点要对应 Zotero 里真实的文献。在 Zotero 里找一篇文献（比如《${EXAMPLE_PAPER_TITLE}》），右键“⑤ 阅读随附的设计说明”选“添加文献…”就会出现文献节点；在 PDF 里选中一段文字创建证据卡，就会出现证据节点。`,
          "Link a Zotero item to add a reference. Select text in its PDF to create a piece of evidence.",
        ),
      },
    });
    ops.push({
      kind: "edge.create",
      value: {
        projectId,
        sourceId: id("Q"),
        targetId: id("HELP"),
        type: "derives",
        rationale: "",
      },
    });
    return { projectId, ops };
  }

  const key = { library: paper.library, itemKey: paper.itemKey };
  ops.push({
    kind: "node.create",
    value: {
      id: id("P"),
      projectId,
      type: "Paper",
      title: paper.title,
      paperLibrary: paper.library,
      paperItemKey: paper.itemKey,
    },
  });
  for (const evidence of EVIDENCE) {
    const evidenceId = id(evidence.ref);
    ops.push(
      {
        kind: "evidence.create",
        value: {
          id: evidenceId,
          ...key,
          attachmentKey: paper.attachmentKey ?? null,
          pageIndex: evidence.pageIndex,
          pageLabel: String(evidence.pageIndex + 1),
          quote: evidence.quote,
          finding: evidence.finding,
        },
      },
      {
        kind: "node.create",
        value: {
          id: id(`${evidence.ref}-node`),
          projectId,
          type: "EvidenceRecord",
          title: evidence.finding,
          evidenceId,
        },
      },
      {
        kind: "evidenceLink.create",
        value: { projectId, evidenceId, nodeId: id(evidence.node), relation: "supports" },
      },
    );
  }
  return { projectId, ops };
}

/** 默认示例的标准布局：主线从左到右，论证和证据在两侧。 */
export function exampleLinearLayout(ops: readonly Operation[]): LayoutPosition[] {
  const nodes = ops.flatMap((op) =>
    op.kind === "node.create" &&
    op.value.id &&
    typeof op.value.type === "string"
      ? [{ id: op.value.id, type: op.value.type, evidenceId: op.value.evidenceId }]
      : [],
  );
  const evidenceNode = new Map(
    nodes.flatMap((node) =>
      typeof node.evidenceId === "string"
        ? [[node.evidenceId, node.id] as const]
        : [],
    ),
  );
  const paperId = nodes.find((node) => node.type === "Paper")?.id;
  const links = ops.flatMap((op) => {
    if (op.kind === "edge.create") {
      const source = op.value.sourceId;
      const target = op.value.targetId;
      if (typeof source !== "string" || typeof target !== "string") return [];
      return [
        {
          source,
          target,
          relation: op.value.type,
        },
      ];
    }
    if (op.kind === "evidenceLink.create") {
      const source =
        typeof op.value.evidenceId === "string"
          ? evidenceNode.get(op.value.evidenceId)
          : undefined;
      return source && typeof op.value.nodeId === "string"
        ? [{ source, target: op.value.nodeId, relation: op.value.relation }]
        : [];
    }
    if (
      op.kind === "paperLink.create" &&
      paperId &&
      typeof op.value.nodeId === "string"
    ) {
      return [
        { source: paperId, target: op.value.nodeId, relation: op.value.relation },
      ];
    }
    return [];
  });
  // 画布会把证据节点自动连到对应文献；排版也保留这条唯一的引用链。
  const evidencePaperLinks = paperId
    ? [...evidenceNode.values()].map((source) => ({
        source,
        target: paperId,
        relation: "cites",
      }))
    : [];
  return linearLayout(nodes, [...links, ...evidencePaperLinks]);
}
