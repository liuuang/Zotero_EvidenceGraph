import { EXAMPLE_PAPER_TITLE } from "../../../src/domain/example";
import type { LayoutPosition, Operation } from "../../../src/domain/model";
import type { BuiltinNodeType, RelationType } from "../../../src/domain/vocabulary";
import type { App } from "../../../src/host/app";
import { Z } from "../_helpers";
import { app } from "../p1/_ui";

const TITLE = "数字图谱 · 关系线避障试用";
type Connection = readonly [source: number, target: number, relation: RelationType];

// 同类型并行关系形成共享主干。交叉关系穿过两侧紧邻的节点，便于试拖。
const LINKS: readonly Connection[] = [
  ...Array.from({ length: 9 }, (_, index): Connection => [index + 1, index + 2, "derives"]),
  [2, 11, "supports"], [3, 12, "supports"], [4, 13, "qualifies"],
  [5, 14, "supports"], [5, 15, "supports"], [7, 16, "informs"], [8, 17, "supports"],
  [1, 18, "informs"], [3, 19, "supports"], [3, 20, "supports"], [5, 21, "supports"],
  [5, 22, "supports"], [7, 23, "qualifies"], [8, 24, "informs"], [9, 25, "informs"],
  [11, 26, "informs"], [13, 27, "supports"], [16, 28, "informs"],
  [19, 29, "informs"], [21, 30, "supports"], [23, 31, "informs"], [25, 32, "informs"],
  [11, 12, "derives"], [12, 19, "qualifies"], [13, 14, "derives"], [14, 21, "contradicts"],
  [15, 20, "qualifies"], [16, 24, "qualifies"], [17, 25, "contradicts"], [18, 19, "derives"],
  [19, 20, "informs"], [21, 22, "qualifies"], [24, 25, "derives"], [26, 27, "derives"],
  [27, 28, "derives"], [29, 30, "derives"], [30, 31, "derives"], [31, 32, "derives"],
  [26, 5, "supports"], [29, 7, "qualifies"], [32, 10, "supports"],
];

const EXTRACTS = [
  {
    title: "证据 01 · 第 1 页",
    pageIndex: 0,
    quote: "当研究者回头检查一个结论时，常常找不到它最初依据的是哪一段原文。",
    targets: [3, 12],
    x: -680,
    y: 340,
  },
  {
    title: "证据 02 · 第 1 页",
    pageIndex: 0,
    quote: "每一条证据都保存原文摘录和页码，可以从图上一键跳回 PDF 中的位置。",
    targets: [6, 16],
    x: -680,
    y: 680,
  },
  {
    title: "证据 03 · 第 2 页",
    pageIndex: 1,
    quote: "所有修改都记录在操作历史里，可以随时查看、比较和撤销。",
    targets: [20, 22],
    x: 690,
    y: 370,
  },
  {
    title: "证据 04 · 第 2 页",
    pageIndex: 1,
    quote: "图谱只是整理思路的辅助，不能代替阅读原文。",
    targets: [9, 25],
    x: 690,
    y: 1080,
  },
] as const;

function numericPosition(number: number): Pick<LayoutPosition, "x" | "y"> {
  if (number <= 10) return { x: 0, y: (number - 1) * 150 };
  if (number <= 17) return { x: -335, y: 90 + (number - 11) * 175 };
  if (number <= 25) return { x: 345, y: 60 + (number - 18) * 170 };
  if (number <= 28) return { x: -680, y: 165 + (number - 26) * 350 };
  return { x: 690, y: 210 + (number - 29) * 335 };
}

function numericType(number: number): BuiltinNodeType {
  if ([1, 3, 6, 11, 18].includes(number)) return "Question";
  if ([8, 10, 15, 17, 22, 25, 28, 31].includes(number)) return "Method";
  return "Idea";
}

/** 只在隔离的 Zotero 验证库中建立试用图，不改动产品默认教程。 */
export async function seedStableObstacleDemo() {
  const dataDir = String(Z().DataDirectory.dir).replaceAll("\\", "/");
  if (!dataDir.toLowerCase().includes("/stable-obstacle-routing-wt/.scaffold/test/")) {
    throw new Error("The numeric routing demo must use the isolated test library");
  }
  const host = app() as App;
  const paper = await host.adapter.ensureExamplePaper(EXAMPLE_PAPER_TITLE);
  const paperItem = await Z().Items.getByLibraryAndKeyAsync(
    Z().Libraries.userLibraryID,
    paper.itemKey,
  );
  if (!paperItem?.id) throw new Error("The bundled example paper has no Zotero item");

  const projectId = host.newId();
  const ids = Array.from({ length: 32 }, () => host.newId());
  const nodeId = (number: number) => ids[number - 1]!;
  const ops: Operation[] = [
    { kind: "project.create", value: { id: projectId, title: TITLE } },
  ];
  const layout: LayoutPosition[] = [];
  for (let number = 1; number <= ids.length; number++) {
    const id = nodeId(number);
    ops.push({
      kind: "node.create",
      value: { id, projectId, type: numericType(number), title: String(number).padStart(3, "0") },
    });
    layout.push({ nodeId: id, ...numericPosition(number) });
  }
  for (const [source, target, type] of LINKS) {
    ops.push({
      kind: "edge.create",
      value: { projectId, sourceId: nodeId(source), targetId: nodeId(target), type },
    });
  }

  const paperNodeId = host.newId();
  ops.push({
    kind: "node.create",
    value: {
      id: paperNodeId, projectId, type: "Paper", title: paper.title,
      paperLibrary: paper.library, paperItemKey: paper.itemKey,
    },
  });
  layout.push({ nodeId: paperNodeId, x: -680, y: 1100 });
  const paperKey = { library: paper.library, itemKey: paper.itemKey };
  for (const number of [4, 12, 23, 28]) {
    ops.push({
      kind: "paperLink.create",
      value: { projectId, nodeId: nodeId(number), ...paperKey, relation: "cites" },
    });
  }

  const evidenceNodes = EXTRACTS.map((extract) => {
    const id = host.newId();
    const evidenceId = host.newId();
    const locator = { paper: paperKey, attachmentKey: paper.attachmentKey, pageIndex: extract.pageIndex };
    ops.push({
      kind: "evidence.create",
      value: {
        id: evidenceId, ...paperKey, attachmentKey: locator.attachmentKey,
        pageIndex: locator.pageIndex, pageLabel: String(locator.pageIndex + 1), quote: extract.quote,
      },
    }, {
      kind: "node.create",
      value: { id, projectId, type: "EvidenceRecord", title: extract.title, evidenceId },
    });
    layout.push({ nodeId: id, x: extract.x, y: extract.y });
    for (const target of extract.targets) {
      ops.push({
        kind: "evidenceLink.create",
        value: { projectId, evidenceId, nodeId: nodeId(target), relation: "informs" },
      });
    }
    return { id, locator };
  });

  await host.handlers.applyOps({ projectId, ops, layout, reason: TITLE });
  const graph = await host.repository.getGraph(projectId);
  if (!graph || graph.nodes.length !== layout.length || graph.layout.length !== layout.length ||
    graph.edges.length !== LINKS.length || graph.paperLinks.length !== 4 ||
    graph.evidence.length !== EXTRACTS.length || graph.evidenceLinks.length !== 8) {
    throw new Error("The numeric diagram did not persist all nodes, links and positions");
  }
  const sources = await host.handlers.checkSources({ projectId });
  if ([...Object.values(sources.papers), ...Object.values(sources.evidence)]
    .some((source) => source.status !== "ok")) {
    throw new Error("The numeric diagram has an unavailable PDF source");
  }
  const evidencePages = await Promise.all(evidenceNodes.map(async ({ id, locator }) => {
    const preview = await host.handlers.previewSource({ locator });
    if (!preview?.pageKnown || preview.pageIndex !== locator.pageIndex) {
      throw new Error("The bundled evidence did not resolve to its PDF page");
    }
    return { nodeId: id, page: preview.pageIndex + 1, attachmentKey: locator.attachmentKey };
  }));
  return {
    projectId,
    focusNodeId: nodeId(1),
    title: TITLE,
    paperItemIds: [Number(paperItem.id)],
    evidenceNodeIds: evidenceNodes.map(({ id }) => id),
    evidencePages,
    counts: {
      nodes: graph.nodes.length,
      numericNodes: ids.length,
      relations: graph.edges.length,
      paperLinks: graph.paperLinks.length,
      evidenceLinks: graph.evidenceLinks.length,
      layout: graph.layout.length,
    },
  };
}
