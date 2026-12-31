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
const projectId = "readme-demo-sources";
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
  const out = PathUtils.join(root(), ".scaffold", "readme-demo", "raw");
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

describe("Public README source demonstrations", function () {
  this.timeout(300000);
  it("captures PDF previews and the actual Zotero external-drop path", async function () {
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
            title: "04 · 文献与 PDF 演示",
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
    await app().repository.setLayout(projectId, [
      { nodeId: "readme-demo-source-question", x: 0, y: 300 },
      { nodeId: paperNodeId, x: 0, y: 0 },
      { nodeId: evidenceNodeId, x: 420, y: 0 },
    ]);
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({
      type: "focusNode",
      projectId,
      nodeId: paperNodeId,
    });
    await waitNode(paperNodeId);
    await click("view-mode-edit");
    frameDoc().querySelector(".react-flow__controls-fitview").click();
    await pause(1000);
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

    const dragged = await createPaper("演示材料｜拖入画布（非真实论文）");
    win().Zotero_Tabs.select("zotero-pane");
    await win().ZoteroPane.selectItem(dragged.id);
    await pause(1000);
    await capture("drop-00", true);
    win().Zotero_Tabs.select("researchgraph-workbench-tab");
    await pause();
    await capture("drop-01", true);
    const flow = frameDoc().querySelector(".react-flow");
    const rect = flow.getBoundingClientRect();
    const transfer = new (frameWindow().DataTransfer)();
    transfer.setData("zotero/item", String(dragged.id));
    const init = {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: rect.left + rect.width * 0.55,
      clientY: rect.top + rect.height * 0.7,
    };
    flow.dispatchEvent(new (frameWindow().DragEvent)("dragover", init));
    flow.dispatchEvent(new (frameWindow().DragEvent)("drop", init));
    const added: any = await waitFor(
      async () =>
        (await app().repository.getGraph(projectId)).nodes.find(
          (n: any) => n.paperItemKey === dragged.key,
        ),
      { label: "drop created paper node" },
    );
    await waitNode(added.id);
    assert.equal(added.type, "Paper");
    await capture("drop-02", true);
    flow.dispatchEvent(new (frameWindow().DragEvent)("drop", init));
    await pause();
    const graph = await app().repository.getGraph(projectId);
    assert.equal(
      graph.nodes.filter((n: any) => n.paperItemKey === dragged.key).length,
      1,
    );
  });
});
