import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app,
  byTestId,
  click,
  closeWorkbench,
  contextMenuOn,
  frameDoc,
  menuSelect,
  openWorkbench,
  openNodeFromDirectory,
  seedGraph,
  screenshot,
  waitTestId,
} from "../p1/_ui";

describe("特殊类型扩展和目录层级", function () {
  this.timeout(60000);
  const projectId = `extension-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;
  const pref = "extensions.zotero.researchgraph.ui.settings";
  let original: any;
  const graph = () => app().repository.getGraph(projectId);
  before(async () => {
    original = Z().Prefs.get(pref, true);
    await closeWorkbench();
    Z().Prefs.set(
      pref,
      JSON.stringify({
        nodeTypes: {
          custom: [
            {
              id: "custom:material1",
              label: "研究材料",
              color: "#123456",
              description: "",
              special: true,
            },
          ],
        },
      }),
      true,
    );
    await seedGraph(
      projectId,
      [
        { id: id("root"), type: "Question", title: "扩展问题", x: 0, y: 0 },
        { id: id("child"), type: "Idea", title: "子节点", x: 0, y: 160 },
        { id: id("other"), type: "Idea", title: "另一个父节点", x: 300, y: 0 },
        {
          id: id("material"),
          type: "custom:material1",
          title: "访谈材料",
          x: 300,
          y: 160,
        },
      ],
      [
        { source: id("root"), target: id("child"), type: "contains" },
        { source: id("root"), target: id("material"), type: "supports" },
        { source: id("material"), target: id("root"), type: "qualifies" },
      ],
    );
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({
      type: "focusNode",
      projectId,
      nodeId: id("root"),
    });
    await waitFor(() => byTestId("node-title")?.value === "扩展问题", {
      label: "root selected",
    });
  });
  after(async () => {
    if (typeof original === "string") Z().Prefs.set(pref, original, true);
    else Z().Prefs.clear(pref, true);
  });
  it("自定义特殊类型自动出现在关联节点下，多条关系不重复列出节点", async () => {
    const section = await waitTestId("section-linked-nodes");
    const group = await waitTestId("section-linked-custom:material1");
    assert.isTrue(section.contains(group));
    assert.isTrue(section.contains(byTestId("sources-board")));

    await click("section-toggle-linked-custom:material1");
    const card = await waitTestId(`linked-node-${id("material")}`);
    assert.equal(group.querySelectorAll('[data-testid^="linked-node-"]').length, 1);
    assert.include(card.textContent, "支持");
    assert.include(card.textContent, "条件");
    card.querySelector("button").click();
    await waitFor(() => byTestId("node-title")?.value === "访谈材料", {
      label: "linked node selected",
    });
  });
  it("设置里的特殊类型分类与关联分块使用同一开关", async () => {
    await click("open-settings");
    await click("settings-tab-nodes");
    await click("settings-select-custom:material1");
    const group = await waitTestId("settings-node-group");
    Object.getOwnPropertyDescriptor(
      frameDoc().defaultView.HTMLSelectElement.prototype,
      "value",
    )!.set!.call(group, "ordinary");
    group.dispatchEvent(new (frameDoc().defaultView.Event)("change", { bubbles: true }));
    await waitFor(
      () =>
        byTestId("types-group-ordinary").contains(
          byTestId("settings-select-custom:material1"),
        ),
      { label: "ordinary group" },
    );
    frameDoc().querySelector(".rg-modal-head button").click();
    await openNodeFromDirectory("扩展问题");
    assert.isNull(byTestId("section-linked-custom:material1"));
  });
  it("文献与证据合并启停，自定义节点可右键删除，默认纯文本且没有通用状态", async () => {
    await openNodeFromDirectory("扩展问题");
    assert.isNull(byTestId("node-status"));
    await click("open-settings");
    await click("settings-tab-usage");
    await click("settings-select-plugin-paper");
    await click("feature-paper");
    await waitFor(
      () =>
        JSON.parse(Z().Prefs.get(pref, true)).disabledSpecialTypes?.includes("paper"),
      { label: "disabled saved" },
    );
    let rejected = false;
    try {
      await app().handlers.applyOps({
        projectId,
        ops: [
          {
            kind: "evidence.create",
            value: { library: "u", itemKey: "ABC00001", quote: "text" },
          },
        ],
      });
    } catch {
      rejected = true;
    }
    assert.isTrue(rejected, "disabled source creation must be rejected at RPC");
    await click("settings-tab-usage");
    await click("settings-select-plugin-paper");
    await click("feature-paper");
    await waitFor(
      () =>
        !JSON.parse(Z().Prefs.get(pref, true)).disabledSpecialTypes?.includes("paper"),
      { label: "enabled saved" },
    );
    await click("settings-tab-nodes");
    await click("settings-select-EvidenceRecord");
    await waitTestId("evidence-mode");
    assert.equal(byTestId("evidence-mode").value, "text");
    await click("settings-tab-nodes");
    await click("settings-select-custom:material1");
    await contextMenuOn(byTestId("settings-select-custom:material1"));
    await menuSelect("catalog-delete");
    await waitFor(() => !byTestId("settings-select-custom:material1"), {
      label: "used custom type removed",
    });
    frameDoc().querySelector(".rg-modal-head button").click();
    await openNodeFromDirectory("访谈材料");
    assert.equal(byTestId("node-title").value, "访谈材料");
    await openNodeFromDirectory("扩展问题");
  });

  const startDrag = async (name: string) => {
    const w = frameDoc().defaultView;
    const transfer = new w.DataTransfer();
    byTestId(`directory-node-${id(name)}`).dispatchEvent(
      new w.DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }),
    );
    await waitTestId("directory-drop-root");
    return { w, transfer };
  };
  const drop = async (from: string, to: string | null) => {
    const { w, transfer } = await startDrag(from);
    const target = to
      ? byTestId(`directory-node-${id(to)}`)
      : byTestId("directory-drop-root");
    target.dispatchEvent(
      new w.DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    );
    target.dispatchEvent(
      new w.DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    );
  };
  it("拖动改变父级并可以撤销，拖到顶层移除父级", async () => {
    await drop("child", "other");
    await waitFor(
      async () =>
        (await graph()).edges.some(
          (e: any) =>
            e.type === "contains" &&
            e.sourceId === id("other") &&
            e.targetId === id("child"),
        ),
      { label: "new parent" },
    );
    await app().mutation.undo(projectId);
    await waitFor(
      async () =>
        (await graph()).edges.some(
          (e: any) =>
            e.type === "contains" &&
            e.sourceId === id("root") &&
            e.targetId === id("child"),
        ),
      { label: "parent restored" },
    );
    await waitTestId(`directory-node-${id("child")}`);
    await drop("child", null);
    await waitFor(
      async () =>
        !(await graph()).edges.some(
          (e: any) => e.type === "contains" && e.targetId === id("child"),
        ),
      { label: "top level" },
    );
    await app().mutation.undo(projectId);
    await waitFor(
      async () =>
        (await graph()).edges.some(
          (e: any) => e.type === "contains" && e.targetId === id("child"),
        ),
      { label: "restored hierarchy" },
    );
    await screenshot("linked-types-and-hierarchy");
  });
});
