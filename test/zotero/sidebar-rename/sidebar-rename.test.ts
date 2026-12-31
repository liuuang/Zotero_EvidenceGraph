import { assert } from "chai";
import { Z, win, waitFor, note, flushNotes } from "../_helpers";
import {
  app, byTestId, click, closeWorkbench, contextMenuOn, frameDoc, frameWindow,
  menuSelect, nodeEl, openWorkbench, seedGraph, selectWorkbenchTab, setValue, waitTestId,
} from "../p1/_ui";
import { createLayerOps, layersFor } from "../../../src/domain/layers";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";

const delay = (ms: number) => Z().Promise.delay(ms);
function key(element: any, value: string) {
  element.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown", {
    bubbles: true, cancelable: true, key: value, code: value,
  }));
}
describe("sidebar live counts and scoped F2", function () {
  this.timeout(60000);
  const projectId = `sidebar-review-${Date.now()}`, second = "analysis";
  const keep = `${projectId}-keep`, remove = `${projectId}-remove`;
  const graph = () => app().repository.getGraph(projectId);
  const count = (layer: string) => Number(byTestId(`layer-item-${layer}`)?.querySelector("small")?.textContent);
  const observations: any[] = [];
  const editors = () => frameDoc().querySelectorAll(".rg-project-rename, .rg-node-title-input");
  before(async () => {
    assert.match(Z().DataDirectory.dir.replaceAll("\\", "/"), /\/\.scaffold\/test\/data$/);
    await closeWorkbench();
    Z().Prefs.set("extensions.zotero.researchgraph.ui.settings", JSON.stringify(DEFAULT_SETTINGS), true);
    Z().Prefs.set("extensions.zotero.researchgraph.ui.viewMode", "edit", true);
    await seedGraph(projectId, [
      { id: keep, type: "Question", title: "在目录选择后按 F2", x: 0, y: 0 },
      { id: remove, type: "Idea", title: "删除后检查图层计数", x: 300, y: 0 },
    ]);
    await app().mutation.apply([
      { kind: "project.update", id: projectId, patch: { title: "侧栏 F2 与计数试用" } },
      ...createLayerOps(await graph(), second, "分析层"),
    ], { projectId });
    await app().handlers.setUiState({ key: "lastProject", value: projectId });
    await openWorkbench(); selectWorkbenchTab();
    win().document.title = "ResearchGraph 侧栏 F2 与图层计数验收 - Zotero";
    await waitTestId(`project-${projectId}`);
    await click("layer-item-default");
    await click("view-mode-edit");
    await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible sidebar review", timeout: 30000 });
    note("review.sidebar.environment", { pid: Services.appinfo.processID, projectId, data: Z().DataDirectory.dir, visibility: frameDoc().visibilityState });
  });
  after(async () => {
    note("review.sidebar.observations", observations);
    await flushNotes();
  });
  async function expectCount(layer: string, expected: number, label: string) {
    const started = Date.now();
    await waitFor(() => count(layer) === expected, { label, timeout: 4000 });
    observations.push({ label, layer, expected, actual: count(layer), elapsedMs: Date.now() - started });
  }
  async function addNode(title: string) {
    const known = new Set((await graph()).nodes.map((node: any) => node.id));
    await contextMenuOn(frameDoc().querySelector(".react-flow__pane"));
    await click("ctx-new-node");
    await menuSelect("new-node-Idea");
    const created: any = await waitFor(async () => (await graph()).nodes.find((node: any) => !known.has(node.id)), { label: "new node stored" });
    const input = await waitTestId("node-title-inline");
    setValue(input, title); key(input, "Enter");
    await waitFor(() => !byTestId("node-title-inline"), { label: "new node title committed" });
    return created.id;
  }
  async function deleteNode(id: string) {
    await waitFor(() => nodeEl(id), { label: "delete target visible" });
    await contextMenuOn(nodeEl(id));
    await menuSelect("delete");
    await waitFor(async () => !(await graph()).nodes.some((node: any) => node.id === id), { label: "node soft-deleted" });
  }
  it("updates layer counts after UI creation, deletion, switching and reopening with soft-deleted membership", async () => {
    await expectCount("default", 2, "initial default count");
    await expectCount(second, 0, "initial analysis count");
    const added = await addNode("本轮新增并删除");
    await expectCount("default", 3, "new default node counted");
    await deleteNode(added);
    await expectCount("default", 2, "deleted new node no longer counted");
    await deleteNode(remove);
    await expectCount("default", 1, "deleted existing node no longer counted");
    const state = layersFor(await graph());
    assert.include(state.layers.find(layer => layer.id === "default")!.nodeIds, remove, "fixture retains the soft-deleted membership that caused the regression");
    await click(`layer-item-${second}`);
    await expectCount(second, 0, "empty analysis layer count after switching");
    const inSecond = await addNode("分析层新增节点");
    await expectCount(second, 1, "new analysis node counted");
    await click("layer-item-default");
    await expectCount("default", 1, "default count stays accurate after switching back");
    await expectCount(second, 1, "analysis count stays accurate while inactive");
    await click(`layer-item-${second}`);
    await deleteNode(inSecond);
    await expectCount(second, 0, "deleted analysis node no longer counted");
    await click("layer-item-default");
    await delay(250);
    await closeWorkbench(); await openWorkbench(); selectWorkbenchTab();
    await expectCount("default", 1, "default count survives reopening");
    await expectCount(second, 0, "analysis count survives reopening");
  });
  it("renames only the focused project, layer or directory row with F2 and keeps canvas F2 independent", async () => {
    await click("layer-item-default");
    const cases = [
      { row: `project-${projectId}`, input: "project-rename", title: "项目行 F2 已验证", read: async () => (await graph()).project.title },
      { row: "layer-item-default", input: "layer-rename-input-default", title: "问题整理层", read: async () => layersFor(await graph()).layers.find(layer => layer.id === "default")!.title },
      { row: `directory-node-${keep}`, input: "directory-node-rename", title: "目录节点 F2 已验证", read: async () => (await graph()).nodes.find((node: any) => node.id === keep).title },
    ];
    for (const current of cases) {
      await click(`directory-node-${keep}`);
      await waitFor(() => nodeEl(keep)?.classList.contains("selected"), { label: "canvas keeps a selected node before sidebar F2" });
      byTestId(current.row).focus(); key(byTestId(current.row), "F2");
      const input = await waitTestId(current.input);
      assert.equal(editors().length, 1, "F2 opens exactly one editor in the focused region");
      assert.equal(frameDoc().activeElement, input);
      setValue(input, current.title); key(input, "Enter");
      await waitFor(async () => await current.read() === current.title, { label: `${current.row} Enter saved` });
      await waitFor(() => !byTestId(current.input), { label: "inline editor closed after Enter" });
      await waitFor(() => frameDoc().activeElement === byTestId(current.row), { label: `${current.row} focus restored after Enter`, timeout: 2000 });
      key(byTestId(current.row), "F2");
      const cancelled = await waitTestId(current.input);
      assert.equal(editors().length, 1);
      setValue(cancelled, "Esc 应放弃此名称"); key(cancelled, "Escape");
      await waitFor(() => !byTestId(current.input), { label: "inline editor closed after Escape" });
      assert.equal(await current.read(), current.title, "Escape preserves the committed title");
      await waitFor(() => frameDoc().activeElement === byTestId(current.row), { label: `${current.row} focus restored after Escape`, timeout: 2000 });
      observations.push({ region: current.row, enter: true, escape: true, exclusive: true, focusRestored: true });
    }
    await click(`directory-node-${keep}`);
    const canvas = frameDoc().querySelector('[data-keyboard-region="canvas"]');
    canvas.focus(); key(canvas, "F2");
    const inline = await waitTestId("node-title-inline");
    assert.equal(editors().length, 1, "canvas F2 keeps its existing inline editor");
    key(inline, "Escape");
    await waitFor(() => !byTestId("node-title-inline"));
    for (const button of ["layer-show-overview", "layer-visible-default"]) {
      byTestId(button).focus(); key(byTestId(button), "F2"); await delay(50);
      assert.equal(editors().length, 0, "non-row layer controls do not rename a node");
    }
    byTestId(`project-${projectId}`).focus();
  });
});
