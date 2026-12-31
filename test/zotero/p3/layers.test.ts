import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import { pierceOps } from "../../../src/domain/layers";
import {
  app,
  byTestId,
  click,
  closeWorkbench,
  contextMenuOn,
  fill,
  fillAndCommit,
  frameDoc,
  frameWindow,
  menuSelect,
  nodeEl,
  openNodeFromDirectory,
  openWorkbench,
  screenshot,
  seedGraph,
  setValue,
  waitTestId,
} from "../p1/_ui";

describe("图层、总览和可配置关联区", function () {
  this.timeout(60000);
  const projectId = `layers-${Date.now()}`,
    id = (name: string) => `${projectId}-${name}`;
  const graph = () => app().repository.getGraph(projectId);
  let second: string;
  const pref = "extensions.zotero.researchgraph.ui.settings";
  let original: unknown;
  before(async () => {
    original = Z().Prefs.get(pref, true);
    await closeWorkbench();
    Z().Prefs.set(pref, "{}", true);
    await seedGraph(
      projectId,
      [
        { id: id("a"), type: "Question", title: "图层问题", x: 0, y: 0 },
        { id: id("b"), type: "Idea", title: "图层主张", x: 300, y: 0 },
      ],
      [{ source: id("a"), target: id("b"), type: "contains" }],
    );
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("a") });
    await waitFor(() => byTestId("node-title")?.value === "图层问题", {
      label: "layer project ready",
    });
  });
  after(async () => {
    if (typeof original === "string") Z().Prefs.set(pref, original, true);
    else Z().Prefs.clear(pref, true);
  });
  it("通过界面创建空图层，跨层引用共享节点", async () => {
    await contextMenuOn(byTestId("layer-list"));
    await menuSelect("layer-new");
    const rename = await waitFor(
      () =>
        frameDoc().querySelector<HTMLInputElement>(
          '[data-testid^="layer-rename-input-"]',
        ),
      { label: "new layer rename" },
    );
    second = rename.dataset.testid!.replace("layer-rename-input-", "");
    const w = frameWindow();
    setValue(rename, "分析层");
    rename.focus();
    rename.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true }));
    await waitTestId(`layer-item-${second}`);
    // 新图层自己是空的；画布和目录显示的是全部可见图层，所以默认层的节点还在。
    assert.deepEqual(JSON.parse((await graph()).project.layers).layers.find((l: any) => l.id === second).nodeIds, []);
    await waitFor(() => frameDoc().querySelectorAll('[data-testid^="directory-node-"]').length === 2, { label: "visible layers listed" });
    // 只看这一层：把默认层藏起来，就是空的。
    await click("layer-visible-default");
    await waitFor(() => frameDoc().querySelectorAll('[data-testid^="directory-node-"]').length === 0, { label: "only the empty layer" });
    await click("layer-visible-default");
    await waitFor(() => frameDoc().querySelectorAll('[data-testid^="directory-node-"]').length === 2);
    await click("layer-item-default");
    await openNodeFromDirectory("图层问题");
    await app().mutation.apply(pierceOps(await graph(), [id("a")]), { projectId });
    await waitFor(
      async () =>
        JSON.parse((await graph()).project.layers)
          .layers.find((l: any) => l.id === second)
          .nodeIds.includes(id("a")),
      { label: "pierced membership" },
    );
    await waitTestId(`node-layer-${second}`);
    await click(`layer-item-${second}`);
    await openNodeFromDirectory("图层问题");
    // 默认层可见时它的节点也在；藏起默认层后只剩共享到这一层的节点。
    await waitTestId(`directory-node-${id("b")}`);
    await click("layer-visible-default");
    await waitFor(() => !byTestId(`directory-node-${id("b")}`), { label: "default layer hidden" });
    await waitTestId(`directory-node-${id("a")}`);
    await click("layer-visible-default");
    await fillAndCommit("node-title", "跨层同步问题");
    await waitFor(
      async () =>
        (await graph()).nodes.find((n: any) => n.id === id("a")).title === "跨层同步问题",
      { label: "shared title saved" },
    );
    await click("layer-item-default");
    await openNodeFromDirectory("跨层同步问题");
  });
  it("图层位置独立、目录筛选不删除节点，刷新后保留选择", async () => {
    await app().repository.setLayout(
      projectId,
      [{ nodeId: id("a"), x: 900, y: 700 }],
      second,
    );
    assert.equal((await graph()).layout.find((p: any) => p.nodeId === id("a")).x, 0);
    await click(`layer-item-${second}`);
    await click("layer-visible-default");
    await fill("node-type-filter", "Question");
    await waitFor(() => !byTestId(`directory-node-${id("b")}`), {
      label: "type filtered",
    });
    assert.lengthOf((await graph()).nodes, 2);
    await fill("node-type-filter", "");
    await waitTestId(`directory-node-${id("a")}`);
    assert.isNull(byTestId(`directory-node-${id("b")}`));
    await waitFor(
      () =>
        JSON.parse(
          Z().Prefs.get("extensions.zotero.researchgraph.ui.layerViews", true) || "{}",
        ).selected?.[projectId] === second,
      { label: "layer view persisted" },
    );
    await closeWorkbench();
    await openWorkbench();
    await waitFor(
      () =>
        JSON.parse(
          Z().Prefs.get("extensions.zotero.researchgraph.ui.layerViews", true) || "{}",
        ).selected?.[projectId] === second,
      {
        label: "layer restored",
      },
    );
    await waitFor(() => Number(nodeEl(id("a"))?.style.transform.includes("900")), {
      label: "layer position restored",
    });
    assert.isNull(byTestId("layers-show-all"));
    for (const layer of JSON.parse((await graph()).project.layers).layers) {
      if (byTestId(`layer-visible-${layer.id}`)?.getAttribute("aria-pressed") === "false")
        await click(`layer-visible-${layer.id}`);
    }
  });
  it("总览展示所有平面和穿透引用，单击选层、双击回到对应层", async () => {
    // “全部”只选中所有图层，不再强制切到多图层视图。
    await click("layer-show-overview");
    assert.isNull(byTestId("layer-overview"));
    await click("view-mode-space");
    await waitTestId("layer-overview");
    assert.isNotNull(byTestId("overview-plane-default"));
    assert.isNotNull(byTestId(`overview-plane-${second}`));
    await waitTestId(`overview-shared-${id("a")}`);
    await screenshot("layers-3d-overview");
    assert.isNotNull(byTestId("layer-gap"));
    await click("view-mode-flat");
    await waitFor(() => byTestId("layer-overview")?.dataset.mode === "flat");
    await screenshot("layers-flat-overview");
    await click("view-mode-space");
    await waitFor(() => !byTestId("layer-overview")?.dataset.transition);
    await click("layers-reset-view");
    const node = await waitTestId(`overview-node-default-${id("a")}`);
    node.dispatchEvent(new (frameWindow().MouseEvent)("click", { bubbles: true }));
    await waitFor(
      () =>
        JSON.parse(
          Z().Prefs.get("extensions.zotero.researchgraph.ui.layerViews", true) || "{}",
        ).selected?.[projectId] === "default",
      { label: "layer selected" },
    );
    assert.isNotNull(byTestId("layer-overview"), "single click stays in the overview");
    (await waitTestId(`overview-node-default-${id("a")}`)).dispatchEvent(new (frameWindow().MouseEvent)("dblclick", { bubbles: true }));
    await waitFor(() => !byTestId("layer-overview"), { label: "back to layer" });
    await waitTestId(`directory-node-${id("a")}`);
  });
  it("独立目录拖动不改连线，关系模式可选择其他关系", async () => {
    await fill("directory-mode", "independent");
    const w = frameWindow(),
      transfer = new w.DataTransfer();
    const from = await waitTestId(`directory-node-${id("a")}`),
      to = await waitTestId(`directory-node-${id("b")}`);
    // The initial hierarchy has b under a. Detach b first, so reversing them does not create a cycle.
    to.dispatchEvent(new w.DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
    const rootDrop = await waitTestId("directory-drop-root");
    rootDrop.dispatchEvent(new w.DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    await waitFor(() => !JSON.parse(Z().Prefs.get("extensions.zotero.researchgraph.ui.directory", true) || "{}")[projectId]?.parents?.[id("b")]);
    from.dispatchEvent(
      new w.DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }),
    );
    to.dispatchEvent(
      new w.DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    );
    to.dispatchEvent(
      new w.DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    );
    await waitFor(
      () =>
        JSON.parse(
          Z().Prefs.get("extensions.zotero.researchgraph.ui.directory", true) || "{}",
        )[projectId]?.parents?.[id("a")] === id("b"),
      { label: "independent hierarchy saved" },
    );
    assert.equal((await graph()).edges[0].sourceId, id("a"));
    await fill("directory-mode", "relation");
    await fill("directory-relation", "supports");
    assert.equal(byTestId("directory-relation").value, "supports");
    await fill("directory-relation", "contains");
  });
  it("文献配置可访问，AI 连接位于高级设置", async () => {
    await openNodeFromDirectory("跨层同步问题");
    await click("open-settings");
    await click("settings-tab-nodes");
    await click("settings-select-Paper");
    await waitTestId("settings-paper");
    assert.isNull(byTestId("settings-tab-ai"));
    await click("settings-tab-advanced");
    await click("settings-select-group-ai");
    await waitTestId("settings-ai");
    await screenshot("layers-special-action-settings");
    frameDoc().querySelector(".rg-modal-head button").click();
  });
  it("移除引用及删除图层可撤销，不删其他层节点", async () => {
    await click(`layer-item-${second}`);
    await openNodeFromDirectory("跨层同步问题");
    await click("node-layer-remove-default");
    await waitFor(
      async () =>
        !JSON.parse((await graph()).project.layers)
          .layers.find((l: any) => l.id === "default")
          .nodeIds.includes(id("a")),
      { label: "unpierced" },
    );
    assert.lengthOf((await graph()).nodes, 2);
    await app().mutation.undo(projectId);
    await waitTestId(`directory-node-${id("a")}`);
    await contextMenuOn(byTestId(`layer-item-${second}`));
    await menuSelect("layer-delete");
    await waitFor(() => !byTestId(`layer-item-${second}`), {
      label: "layer deleted",
    });
    await app().mutation.undo(projectId);
    await waitTestId(`layer-item-${second}`);
  });
});
