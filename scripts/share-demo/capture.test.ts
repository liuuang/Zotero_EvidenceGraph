import { assert } from "chai";
import { Z, win, createPaper, waitFor } from "../../test/zotero/_helpers";
import {
  app,
  frameDoc,
  frameWindow,
  openWorkbench,
  closeWorkbench,
  waitNode,
  nodeEl,
  click,
} from "../../test/zotero/p1/_ui";
import { DEFAULT_SETTINGS } from "../../src/domain/settings";

const pause = (ms = 650) => new Promise((resolve) => setTimeout(resolve, ms));
const projectId = "xhs-color-demo";
const paperNodeId = "readme-demo-source-paper";
const evidenceNodeId = "readme-demo-source-evidence";
const root = () =>
  PathUtils.parent(PathUtils.parent(PathUtils.parent(Z().DataDirectory.dir)));

async function capture(name: string, wholeWindow = false) {
  await pause();
  const w = wholeWindow ? win() : frameWindow();
  await w.document.fonts.ready;
  const canvas = w.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = Math.ceil(w.innerWidth);
  canvas.height = Math.ceil(w.innerHeight);
  canvas.getContext("2d").drawWindow(w, 0, 0, canvas.width, canvas.height, "white");
  const bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), (c) =>
    c.charCodeAt(0),
  );
  const out = PathUtils.join(root(), ".scaffold", "xhs-color", "raw");
  await (globalThis as any).IOUtils.makeDirectory(out, { ignoreExisting: true });
  await (globalThis as any).IOUtils.write(PathUtils.join(out, name + ".png"), bytes);
}

async function hover(id: string) {
  const node = await waitNode(id);
  node.dispatchEvent(
    new (frameWindow().MouseEvent)("mouseover", {
      bubbles: true,
      relatedTarget: frameDoc().body,
    }),
  );
  const image: any = await waitFor(
    () => frameDoc().querySelector('[data-testid="hover-preview-image"]'),
    { timeout: 60000, label: "real rendered PDF preview" },
  );
  await waitFor(() => image.complete && image.naturalWidth > 0, {
    label: "PDF preview image loaded",
  });
  assert.isAbove(image.naturalWidth, 0);
}

async function unhover(id: string) {
  nodeEl(id).dispatchEvent(
    new (frameWindow().MouseEvent)("mouseout", {
      bubbles: true,
      relatedTarget: frameDoc().body,
    }),
  );
  await waitFor(() => !frameDoc().querySelector('[data-testid="hover-preview"]'), {
    label: "preview closed",
  });
}

describe("Linear share demo", function () {
  this.timeout(300000);
  it("captures colored linear examples and verifies unified edge style", async function () {
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
    if (frameDoc()) await closeWorkbench();
    Z().Prefs.set("extensions.zotero.researchgraph.exampleInitialized", true, true);
    Z().Prefs.set("ui.systemUsesDarkTheme", 1, true);
    Z().Prefs.set("layout.css.prefers-color-scheme.content-override", 0, true);
    const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    settings.user.name = "演示";
    settings.canvas.editorBadge = "hide";
    settings.canvas.minimap = false;
    settings.dev.hideHints = true;
    settings.dev.hoverPreview = "page";
    settings.nodeTypes.colorHidden = ["Question"]; // Legacy flags must not hide the unified edge style.
    settings.canvas.edgeLabels = false;
    settings.focus.fadeDistance = 3;
    settings.focus.minOpacity = 0.25;
    Z().Prefs.set(
      "extensions.zotero.researchgraph.ui.settings",
      JSON.stringify(settings),
      true,
    );
    Z().Prefs.set(
      "extensions.zotero.researchgraph.ui.panelSizes",
      JSON.stringify({ left: 225, right: 0, projects: 140 }),
      true,
    );
    Z().Prefs.set("extensions.zotero.researchgraph.ui.viewMode", "edit", true);
    win().restore();
    win().resizeTo(1500, 960);
    const paper = await createPaper("演示材料｜学习策略比较记录（非真实论文）");
    const attachment = await Z().Attachments.importFromFile({
      file: PathUtils.join(root(), "scripts", "readme-demo", "demo-material.pdf"),
      parentItemID: paper.id,
    });
    await app().repository.saveSnapshots([
      {
        library: "u",
        itemKey: paper.key,
        snapshot: {
          title: "演示材料：学习策略比较记录",
          creators: "",
          year: "",
          publication: "非真实论文",
          doi: "",
        },
      },
    ]);
    await app().mutation.apply(
      [
        {
          kind: "project.create",
          value: {
            id: projectId,
            title: "文献阅读思路 · 彩色",
            description: "公开演示材料，非真实论文。",
          },
        },
        {
          kind: "node.create",
          value: {
            id: "readme-demo-source-question",
            projectId,
            type: "Question",
            title: "怎样核查文献中的材料？",
          },
        },
        {
          kind: "node.create",
          value: {
            id: paperNodeId,
            projectId,
            type: "Paper",
            title: "演示材料：学习策略记录",
            paperLibrary: "u",
            paperItemKey: paper.key,
          },
        },
        {
          kind: "evidence.create",
          value: {
            id: "readme-demo-source-excerpt",
            library: "u",
            itemKey: paper.key,
            attachmentKey: attachment.key,
            pageIndex: 1,
            pageLabel: "2",
            quote: "比较学习策略时，应分别记录即时表现与延迟表现，并说明练习间隔。",
            finding: "演示摘录：分别记录评价指标",
            reviewStatus: "suggested",
          },
        },
        {
          kind: "node.create",
          value: {
            id: evidenceNodeId,
            projectId,
            type: "EvidenceRecord",
            title: "演示摘录：区分评价指标",
            evidenceId: "readme-demo-source-excerpt",
          },
        },
      ],
      { projectId },
    );
    await app().mutation.apply([
      {kind:"node.update", id:"readme-demo-source-question", patch:{title:"怎样记住读过的内容？"}},
      {kind:"node.create", value:{id:"xhs-idea1",projectId,type:"Idea",title:"试试读完后主动回忆"}},
      {kind:"node.create", value:{id:"xhs-q2",projectId,type:"Question",title:"隔多久再复习？"}},
      {kind:"node.create", value:{id:"xhs-idea2",projectId,type:"Idea",title:"比较不同复习间隔"}},
      {kind:"node.create", value:{id:"xhs-paper2",projectId,type:"Paper",title:"学习策略记录 · 另一条线索",paperLibrary:"u",paperItemKey:paper.key}},
      {kind:"evidence.create",value:{id:"xhs-ev2",library:"u",itemKey:paper.key,attachmentKey:attachment.key,pageIndex:1,pageLabel:"2",quote:"比较学习策略时，应分别记录即时表现与延迟表现，并说明练习间隔。",finding:"记录练习间隔",reviewStatus:"suggested"}},
      {kind:"node.create",value:{id:"xhs-evidence2",projectId,type:"EvidenceRecord",title:"记录练习间隔",evidenceId:"xhs-ev2"}},
      {kind:"evidenceLink.create",value:{projectId,evidenceId:"readme-demo-source-excerpt",nodeId:"xhs-idea1",relation:"informs"}}, {kind:"evidenceLink.create",value:{projectId,evidenceId:"xhs-ev2",nodeId:"xhs-idea2",relation:"informs"}}, ...[["xhs-idea1","readme-demo-source-question","addresses"],["xhs-idea2","xhs-q2","addresses"]].map(([sourceId,targetId,type],i)=>({kind:"edge.create",value:{id:"xhs-edge"+i,projectId,sourceId,targetId,type}}))
    ],{projectId});
    await app().repository.setLayout(projectId, [
      {nodeId:"readme-demo-source-question",x:0,y:0},
      {nodeId:"xhs-idea1",x:280,y:0},
      {nodeId:evidenceNodeId,x:560,y:0},
      {nodeId:paperNodeId,x:840,y:0},
      {nodeId:"xhs-q2",x:0,y:220},
      {nodeId:"xhs-idea2",x:280,y:220},
      {nodeId:"xhs-evidence2",x:560,y:220},
      {nodeId:"xhs-paper2",x:840,y:220},
    ]);
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({
      type: "focusNode",
      projectId,
      nodeId: paperNodeId,
    });
    await waitNode(paperNodeId);
    await click("view-mode-edit");
    await pause(1800); frameDoc().querySelector(".react-flow__controls-fitview").click();
    await pause(1800);
    assert.isFalse(nodeEl("readme-demo-source-question").classList.contains("rg-node-color-hidden"));
    await capture("pdf-00");
    await hover(paperNodeId);
    await capture("pdf-01");
    await unhover(paperNodeId);
    await hover(evidenceNodeId);
    assert.include(
      frameDoc().querySelector('[data-testid="hover-preview"]').textContent,
      "2",
    );
    await capture("pdf-02");
    await unhover(evidenceNodeId);

    Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId,nodeId:"readme-demo-source-question"});
    await pause();
    await click("view-mode-read");
    const c = frameDoc().querySelector('[data-keyboard-region="canvas"]');
    c.focus();
    await capture("nav-00");
    c.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));
    await pause();
    await capture("nav-01");
    c.dispatchEvent(new (frameWindow().KeyboardEvent)("keyup",{key:"ArrowRight",bubbles:true,cancelable:true}));
    await pause();
    await capture("nav-02");
    await click("view-mode-edit"); await pause(1800); frameDoc().querySelector(".react-flow__controls-fitview").click(); await pause(1800); const graph = await app().repository.getGraph(projectId);
    await click("open-settings");
    await click("settings-tab-appearance");
    await click("settings-select-group-nodes");
    await pause();
    const edgeStyle:any = frameDoc().querySelector('[data-testid="canvas-node-color-style"]');
    assert.isOk(edgeStyle);
    assert.include(frameDoc().body.textContent,"节点边缘样式");
    assert.isNull(frameDoc().querySelector('[data-testid^="type-color-visible-"]'));
    edgeStyle.value = "none";
    edgeStyle.dispatchEvent(new (frameWindow().Event)("change",{bubbles:true}));
    await pause();
    assert.isOk(frameDoc().querySelector('[data-node-color="none"]'));
    edgeStyle.value = "wrap";
    edgeStyle.dispatchEvent(new (frameWindow().Event)("change",{bubbles:true}));
    await pause();
    assert.isOk(frameDoc().querySelector('[data-node-color="wrap"]'));
    await capture("settings-edge-style");
    await (globalThis as any).IOUtils.writeUTF8(PathUtils.join(root(),".scaffold","xhs-color","graph.json"),JSON.stringify(graph,null,2));
  });
});





