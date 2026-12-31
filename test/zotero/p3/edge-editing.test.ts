import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import { app, click, contextMenuOn, frameDoc, menuSelect, nodeEl, openWorkbench, seedGraph, waitEdge, waitNode, waitTestId, screenshot } from "../p1/_ui";

describe("关系反转与连接点", function () {
  this.timeout(30000);
  const projectId = `edge-edit-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;
  const graph = () => app().repository.getGraph(projectId);
  before(async () => {
    await seedGraph(projectId, [
      { id: id("a"), type: "Idea", title: "起点", x: 0, y: 0 },
      { id: id("b"), type: "Idea", title: "终点", x: 350, y: 0 },
      { id: id("c"), type: "Idea", title: "拖拽目标", x: 350, y: 220 },
    ], [{ source: id("a"), target: id("b"), type: "supports" }]);
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("a") });
    await waitNode(id("a"));
  });
  it("关系菜单提供引申，去掉三个旧选项，选择后方向不变", async () => {
    const before = (await graph()).edges[0];
    const element = await waitEdge(".react-flow__edge.rg-edge-supports");
    await contextMenuOn(element.querySelector("path") ?? element);
    await click("ctx-change-relation");
    await waitTestId("ctx-change-relation-derives");
    for (const relation of ["derived_from", "addresses", "informs"]) {
      assert.isNull(frameDoc().querySelector(`[data-testid="ctx-change-relation-${relation}"]`));
    }
    await menuSelect("change-relation-derives");
    await waitFor(async () => (await graph()).edges[0].type === "derives");
    const edge = (await graph()).edges[0];
    assert.equal(edge.sourceId, before.sourceId);
    assert.equal(edge.targetId, before.targetId);
    await app().mutation.undo(projectId);
  });
  it("右键反转后保留内容，支持撤销和重做", async () => {
    const before = (await graph()).edges[0];
    const element = await waitEdge(".react-flow__edge.rg-edge-supports");
    await contextMenuOn(element.querySelector("path") ?? element);
    await screenshot("edge-reverse-menu");
    await menuSelect("reverse-direction");
    await waitFor(async () => (await graph()).edges[0].sourceId === id("b"));
    const reversed = (await graph()).edges[0];
    assert.equal(reversed.id, before.id);
    assert.equal(reversed.targetId, id("a"));
    assert.equal(reversed.type, before.type);
    assert.equal(reversed.rationale, before.rationale);
    await app().mutation.undo(projectId);
    assert.equal((await graph()).edges[0].sourceId, id("a"));
    await app().mutation.redo(projectId);
    assert.equal((await graph()).edges[0].sourceId, id("b"));
  });
  it("编辑模式四边都是条形连接带，连线路径命中区加宽", async () => {
    await click("view-mode-edit");
    await contextMenuOn(frameDoc().querySelector(".react-flow__pane"));
    await menuSelect("fit");
    await Z().Promise.delay(700);
    const handle = nodeEl(id("a")).querySelector(".rg-handle");
    const view = frameDoc().defaultView;
    // 样式检查用浏览器的伪类锁，避免原生鼠标落在其他窗口时影响悬停结果。
    const inspector = (globalThis as any).InspectorUtils;
    const node = handle.closest(".react-flow__node");
    inspector.addPseudoClassLock(node, ":hover", false);
    try {
      await waitFor(() => view.getComputedStyle(handle).opacity === "0", { label: `handle hidden: opacity=${view.getComputedStyle(handle).opacity}` });
      inspector.addPseudoClassLock(node, ":hover", true);
      await waitFor(() => parseFloat(view.getComputedStyle(handle).opacity) > 0, { label: `hover handle visible: opacity=${view.getComputedStyle(handle).opacity}` });
      inspector.addPseudoClassLock(node, ":hover", false);
    await waitFor(() => view.getComputedStyle(handle).opacity === "0", { label: `handle hidden: opacity=${view.getComputedStyle(handle).opacity}, mode=${frameDoc().querySelector("[data-view-mode]")?.getAttribute("data-view-mode")}` });
    for (const side of ["top", "bottom", "left", "right"]) {
      const strip = nodeEl(id("a")).querySelector(`.react-flow__handle-${side}`);
      const rect = strip.getBoundingClientRect();
      const horizontal = side === "top" || side === "bottom";
      assert.isAbove(horizontal ? rect.width : rect.height, horizontal ? rect.height * 5 : rect.width * 5);
      for (const fraction of [0.15, 0.5, 0.85]) {
        const x = rect.left + rect.width * (horizontal ? fraction : 0.5);
        const y = rect.top + rect.height * (horizontal ? 0.5 : fraction);
        assert.equal(frameDoc().elementFromPoint(x, y), strip, `${side} ${fraction} 命中连接带`);
      }
    }
    const edge = await waitEdge(".react-flow__edge.rg-edge-supports");
    assert.equal(edge.querySelector(".react-flow__edge-interaction").getAttribute("stroke-width"), "28");
    } finally {
      inspector.removePseudoClassLock(node, ":hover");
    }
  });
  it("阅览隐藏连接带，仍可从边缘非中心位置拖出关系", async () => {
    await click("view-mode-read");
    const doc = frameDoc();
    const view = doc.defaultView;
    const handle = nodeEl(id("a")).querySelector(".react-flow__handle-bottom");
    await waitFor(() => view.getComputedStyle(handle).opacity === "0");
    const start = handle.getBoundingClientRect();
    const end = nodeEl(id("c")).getBoundingClientRect();
    const options = (rect: any) => ({ bubbles: true, cancelable: true, button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
    const startPoint = { ...options(start), clientX: start.left + start.width * 0.15, clientY: start.bottom + 2 };
    const hit = doc.elementFromPoint(startPoint.clientX, startPoint.clientY);
    assert.equal(hit, handle, "远离边缘中心仍能命中连接带");
    assert.notEqual(doc.elementFromPoint(startPoint.clientX, start.bottom + 8), handle,
      "阅览模式不再命中较远的位置");
    hit.dispatchEvent(new view.MouseEvent("mousedown", startPoint));
    doc.dispatchEvent(new view.MouseEvent("mousemove", options(end)));
    await new Promise((resolve) => setTimeout(resolve, 100));
    doc.dispatchEvent(new view.MouseEvent("mouseup", options(end)));
    const contains = await waitFor(() => Array.from(frameDoc().querySelectorAll(".rg-relation-choice")).find((button: any) => button.querySelector("span")?.textContent.trim() === "包含"), { label: "contains relation choice" });
    (contains as any).click();
    await waitFor(async () => (await graph()).edges.some((e: any) => e.sourceId === id("a") && e.targetId === id("c")));
    await screenshot("edge-larger-handles");
  });
  it("外观节点设置可切换点与边线，保存后重载仍生效", async () => {
    await click("open-settings");
    await click("settings-tab-appearance");
    await click("settings-select-group-nodes");
    const select = await waitTestId("canvas-connection-hit-area");
    const view = frameDoc().defaultView;
    const setMode = (value: string) => {
      Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, "value")!.set!.call(select, value);
      select.dispatchEvent(new view.Event("change", { bubbles: true }));
    };
    setMode("point");
    await waitFor(() => view.getComputedStyle(nodeEl(id("a")).querySelector(".rg-handle")).width === "10px");
    const pref = "extensions.zotero.researchgraph.ui.settings";
    await waitFor(() => JSON.parse(Z().Prefs.get(pref, true) || "{}").canvas?.connectionHitArea === "point");
    setMode("edge");
    await waitFor(() => JSON.parse(Z().Prefs.get(pref, true) || "{}").canvas?.connectionHitArea === "edge");
    const before = frameDoc();
    before.defaultView.location.reload();
    await waitFor(() => frameDoc() !== before && nodeEl(id("a")));
    assert.equal(nodeEl(id("a")).querySelector(".rg-node").dataset.connectionHitArea, "edge");
  });
});
