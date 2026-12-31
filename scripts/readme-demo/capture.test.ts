import { assert } from "chai";
import { Z, win, createPaper } from "../../test/zotero/_helpers";
import {
  app,
  frameDoc,
  frameWindow,
  openWorkbench,
  closeWorkbench,
  click,
  nodeEl,
  waitNode,
} from "../../test/zotero/p1/_ui";
import { DEFAULT_SETTINGS } from "../../src/domain/settings";

// This fixture runs only in scaffold's disposable Zotero test profile.
const pause = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms));
const prefix = "readme-demo-";
const out = PathUtils.join(
  PathUtils.parent(PathUtils.parent(PathUtils.parent(Z().DataDirectory.dir))),
  ".scaffold",
  "readme-demo",
  "raw",
);
const n = (id: string, type: string, title: string, x: number, y: number, body = "") => ({
  id,
  type,
  title,
  x,
  y,
  body,
});
const examples = [
  {
    key: "learning",
    title: "01 · 学习方法比较",
    nodes: [
      n(
        "q",
        "Question",
        "怎样记住读过的内容？",
        20,
        190,
        "演示案例：把笼统的问题拆成可比较的想法和可执行的行动。",
      ),
      n("idea", "Idea", "尝试主动回忆", 310, 100, "待检验的想法，不是已经证实的结论。"),
      n("spacing", "Idea", "安排间隔复习", 310, 300),
      n("concept", "Concept", "区分熟悉感与记忆", 20, -10),
      n("why", "Warrant", "用延迟测试检查记忆", 310, -100),
      n("action", "Method", "做一次两周小比较", 610, 190),
      n("measure", "Concept", "记录正确率与用时", 610, 390),
    ],
    edges: [
      ["idea", "q", "addresses"],
      ["spacing", "q", "addresses"],
      ["concept", "idea", "informs"],
      ["why", "idea", "supports"],
      ["action", "idea", "derived_from"],
      ["action", "spacing", "derived_from"],
      ["measure", "action", "informs"],
    ],
  },
  {
    key: "argument",
    title: "02 · 文献观点辨析",
    nodes: [
      n(
        "q",
        "Question",
        "分散练习总是更好吗？",
        20,
        190,
        "演示问题：先辨析观点，再核查证据。",
      ),
      n(
        "claim",
        "Idea",
        "分散练习可能更有效",
        320,
        190,
        "这是待核查的判断。不能只收集支持材料，也要检查反例与适用条件。",
      ),
      n(
        "support",
        "Warrant",
        "支持：关注长期保持",
        320,
        -30,
        "演示论证：如果目标是长期保持，应比较延迟测验，而不只看练习结束时的表现。",
      ),
      n(
        "against",
        "Warrant",
        "反驳：短时表现未必更好",
        640,
        190,
        "演示反论证：即时成绩与长期保持不是同一个指标。",
      ),
      n(
        "condition",
        "Concept",
        "条件：任务与间隔",
        320,
        410,
        "任务难度、已有经验和复习间隔可能改变结论的适用范围。",
      ),
      n(
        "check",
        "Method",
        "下一步：核查研究设计",
        640,
        410,
        "查找真实文献并检查测验时间、样本与比较条件。",
      ),
    ],
    edges: [
      ["claim", "q", "addresses"],
      ["support", "claim", "supports"],
      ["against", "claim", "contradicts"],
      ["condition", "claim", "qualifies"],
      ["check", "condition", "derived_from"],
    ],
  },
  {
    key: "planning",
    title: "03 · 研究计划",
    nodes: [
      n("q", "Question", "怎样检验一种学习策略？", 20, 160),
      n(
        "hypothesis",
        "Idea",
        "假设：延迟回忆更准确",
        310,
        40,
        "仅用于展示研究计划的假设。",
      ),
      n(
        "design",
        "Method",
        "比较两种练习安排",
        610,
        160,
        "让材料、学习时长与测试条件尽量一致。",
      ),
      n("outcome", "Concept", "指标：一周后的正确率", 310, 280),
      n("control", "Warrant", "保持材料与时长一致", 610, -40),
      n("pilot", "Method", "先做一次流程试跑", 910, 160),
      n("next", "Method", "记录问题并调整方案", 910, 360),
    ],
    edges: [
      ["hypothesis", "q", "addresses"],
      ["design", "hypothesis", "derived_from"],
      ["outcome", "design", "informs"],
      ["control", "design", "qualifies"],
      ["pilot", "design", "derived_from"],
      ["next", "pilot", "derived_from"],
    ],
  },
];
const nodeId = (key: string, id: string) => prefix + key + "-" + id;
async function seed(example: (typeof examples)[number]) {
  const projectId = prefix + example.key;
  const ops: any[] = [
    {
      kind: "project.create",
      value: {
        id: projectId,
        title: example.title,
        description: "公开演示数据，不代表真实研究结论。",
      },
    },
  ];
  for (const node of example.nodes)
    ops.push({
      kind: "node.create",
      value: {
        id: nodeId(example.key, node.id),
        projectId,
        type: node.type,
        title: node.title,
        body: node.body,
      },
    });
  example.edges.forEach(([from, to, type], i) =>
    ops.push({
      kind: "edge.create",
      value: {
        id: projectId + "-edge-" + i,
        projectId,
        sourceId: nodeId(example.key, from!),
        targetId: nodeId(example.key, to!),
        type,
      },
    }),
  );
  await app().mutation.apply(ops, { projectId });
  await app().repository.setLayout(
    projectId,
    example.nodes.map((node) => ({
      nodeId: nodeId(example.key, node.id),
      x: node.x,
      y: node.y,
    })),
  );
}
async function capture(name: string) {
  await pause(650);
  const w = frameWindow();
  await w.document.fonts.ready;
  const canvas = w.document.createElement("canvas");
  canvas.width = Math.ceil(w.innerWidth);
  canvas.height = Math.ceil(w.innerHeight);
  // drawWindow captures web content, not the OS cursor or desktop highlight overlays.
  canvas.getContext("2d").drawWindow(w, 0, 0, canvas.width, canvas.height, "white");
  const bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), (c) =>
    c.charCodeAt(0),
  );
  await (globalThis as any).IOUtils.makeDirectory(out, { ignoreExisting: true });
  await (globalThis as any).IOUtils.write(PathUtils.join(out, name + ".png"), bytes);
}
async function key(type: string, key: string) {
  const c = frameDoc().querySelector('[data-keyboard-region="canvas"]');
  c.dispatchEvent(
    new (frameWindow().KeyboardEvent)(type, { key, bubbles: true, cancelable: true }),
  );
  await pause(200);
}
async function show(keyName: string, focus = "q", right = 0) {
  if (frameDoc()) await closeWorkbench();
  Z().Prefs.set(
    "extensions.zotero.researchgraph.ui.panelSizes",
    JSON.stringify({ left: 225, right, projects: 140 }),
    true,
  );
  await openWorkbench();
  Z().ResearchGraph.hooks.dispatch({
    type: "focusNode",
    projectId: prefix + keyName,
    nodeId: nodeId(keyName, focus),
  });
  await waitNode(nodeId(keyName, focus));
  await pause(900);
  await click("view-mode-edit");
  const c = frameDoc().querySelector('[data-keyboard-region="canvas"]');
  c.focus();
  frameDoc().querySelector(".react-flow__controls-fitview")?.click();
  await pause(700);
}

describe("Public README demonstrations", function () {
  this.timeout(300000);
  it("captures six screenshots and real keyboard navigation frames", async function () {
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
    Z().Prefs.set("extensions.zotero.researchgraph.exampleInitialized", true, true);
    Z().Prefs.set("dom.min_background_timeout_value", 0, true);
    Z().Prefs.set("dom.timeout.enable_budget_timer_throttling", false, true);
    Z().Prefs.set("widget.windows.window_occlusion_tracking.enabled", false, true);
    Z().Prefs.set("ui.systemUsesDarkTheme", 1, true);
    Z().Prefs.set("layout.css.prefers-color-scheme.content-override", 0, true);
    const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    settings.user.name = "演示";
    settings.canvas.editorBadge = "hide";
    settings.colors.nodeTypes.Method = "#929dff";
    settings.colors.nodeTypes.Question = "#f08080";
    settings.colors.nodeTypes.Warrant = "#d4a071";
    settings.canvas.minimap = false;
    settings.dev.hideHints = true;
    settings.dev.hoverPreview = "off";
    settings.focus.fadeDistance = 3;
    settings.focus.minOpacity = 0.12;
    Z().Prefs.set(
      "extensions.zotero.researchgraph.ui.settings",
      JSON.stringify(settings),
      true,
    );
    Z().Prefs.set("extensions.zotero.researchgraph.ui.viewMode", "edit", true);
    try {
      win().restore();
      win().resizeTo(1500, 960);
    } catch {}
    for (const example of examples) await seed(example);
    const paper = await createPaper("演示材料｜学习策略比较记录（非真实论文）");
    await app().repository.saveSnapshots([
      {
        library: "u",
        itemKey: paper.key,
        snapshot: {
          title: "演示材料：学习策略记录",
          creators: "",
          year: "",
          publication: "非真实论文",
          doi: "",
        },
      },
    ]);
    const projectId = prefix + "argument";
    await app().mutation.apply(
      [
        {
          kind: "evidence.create",
          value: {
            id: prefix + "evidence",
            library: "u",
            itemKey: paper.key,
            quote:
              "演示材料：比较学习策略时，应分别记录即时表现与延迟表现，并说明练习间隔。",
            finding: "演示摘录：先区分评价指标",
            pageLabel: "演示",
            reviewStatus: "suggested",
          },
        },
        {
          kind: "node.create",
          value: {
            id: nodeId("argument", "evidence"),
            projectId,
            type: "EvidenceRecord",
            title: "演示摘录：区分评价指标",
            evidenceId: prefix + "evidence",
          },
        },
        {
          kind: "evidenceLink.create",
          value: {
            projectId,
            evidenceId: prefix + "evidence",
            nodeId: nodeId("argument", "support"),
            relation: "informs",
          },
        },
      ],
      { projectId },
    );
    await app().repository.setLayout(projectId, [
      { nodeId: nodeId("argument", "evidence"), x: 20, y: -30 },
    ]);
    await show("learning");
    await key("keydown", "Escape");
    await capture("01-learning");
    await show("argument");
    await key("keydown", "Escape");
    await capture("02-argument");
    await show("argument", "evidence", 400);
    await click("evidence-toggle-" + prefix + "evidence");
    await capture("03-evidence");
    await show("planning");
    await key("keydown", "Escape");
    await capture("04-planning");
    const graph = await app().repository.getGraph(prefix + "planning");
    const assignedEdges = new Set<string>();
    const makeLayer = (id: string, title: string, refs: string[]) => ({
      id,
      title,
      nodeIds: refs.map((r) => nodeId("planning", r)),
      edgeIds: graph.edges
        .filter(
          (e: any) =>
            !assignedEdges.has(e.id) &&
            refs.some((r) => nodeId("planning", r) === e.sourceId) &&
            refs.some((r) => nodeId("planning", r) === e.targetId),
        )
        .map((e: any) => {
          assignedEdges.add(e.id);
          return e.id;
        }),
      paperLinkIds: [],
      evidenceLinkIds: [],
    });
    await app().mutation.apply(
      [
        {
          kind: "project.update",
          id: graph.project.id,
          patch: {
            layers: JSON.stringify({
              version: 1,
              layers: [
                makeLayer("default", "问题与假设", ["q", "hypothesis", "outcome"]),
                makeLayer("design", "方法与指标", [
                  "q",
                  "hypothesis",
                  "design",
                  "control",
                  "outcome",
                ]),
                makeLayer("action", "执行与改进", ["q", "design", "pilot", "next"]),
              ],
            }),
          },
        },
      ],
      { projectId: graph.project.id },
    );
    for (const [layerId, refs] of Object.entries({
      default: ["q", "hypothesis", "outcome"],
      design: ["q", "hypothesis", "design", "control", "outcome"],
      action: ["q", "design", "pilot", "next"],
    })) {
      await app().repository.setLayout(
        graph.project.id,
        refs.map((ref, i) => ({
          nodeId: nodeId("planning", ref),
          x: (i % 2) * 450,
          y: Math.floor(i / 2) * 160,
        })),
        layerId,
      );
    }
    await show("planning");
    await click("layer-show-overview");
    await pause();
    await click("layer-overview-flat");
    await capture("05-layers");
    await show("argument", "claim");
    await click("view-mode-read");
    frameDoc().querySelector('[data-keyboard-region="canvas"]').focus();
    await capture("06-reading");
    await capture("nav-00");
    await key("keydown", "ArrowUp");
    assert.isOk(nodeEl(nodeId("argument", "support")).querySelector(".is-preselected"));
    await capture("nav-01");
    await key("keydown", "ArrowRight");
    await key("keyup", "ArrowRight");
    await capture("nav-02");
    await key("keydown", "ArrowRight");
    await key("keyup", "ArrowRight");
    await capture("nav-03");
    await key("keydown", "ArrowLeft");
    await key("keyup", "ArrowLeft");
    await capture("nav-04");
    assert.isTrue(nodeEl(nodeId("argument", "claim")).classList.contains("selected"));
    await key("keyup", "ArrowUp");
    await capture("nav-05");
    assert.isFalse(nodeEl(nodeId("argument", "claim")).classList.contains("selected"));
  });
});
