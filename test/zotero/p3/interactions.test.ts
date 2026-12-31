import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app,
  byTestId,
  click,
  contextMenuOn,
  frameDoc,
  menuSelect,
  nodeEl,
  openWorkbench,
  screenshot,
  seedGraph,
  waitEdge,
  waitNode,
  waitTestId,
} from "../p1/_ui";

/* 右键菜单、快捷键、节点上的修改者标记。 */

describe("右键菜单、快捷键和修改者", function () {
  this.timeout(90000);

  const projectId = `interact-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;
  const SETTINGS_PREF = "extensions.zotero.researchgraph.ui.settings";
  const graph = () => app().repository.getGraph(projectId);
  const view = () => frameDoc().defaultView;
  const press = (init: Record<string, unknown>) =>
    frameDoc().body.dispatchEvent(
      new (view().KeyboardEvent)("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  const select = async (name: string) => {
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id(name) });
    await waitFor(() => nodeEl(id(name))?.classList.contains("selected"), {
      label: `select ${name}`,
    });
  };

  before(async function () {
    Z().Prefs.clear(SETTINGS_PREF, true);
    await seedGraph(
      projectId,
      [
        { id: id("root"), type: "Question", title: "总问题", x: 0, y: 0 },
        { id: id("child"), type: "Idea", title: "子主张", x: 0, y: 200 },
      ],
      [{ source: id("root"), target: id("child"), type: "contains" }],
    );
    await openWorkbench();
    await select("root");
  });

  after(function () {
    Z().Prefs.clear(SETTINGS_PREF, true);
  });

  describe("右键菜单", function () {
    it("详情面板里不再有新建子节点和删除按钮", async function () {
      await waitTestId("node-panel");
      assert.isNull(byTestId("node-add-child"));
      assert.isNull(byTestId("node-delete"));
    });

    it("空白处右键在点击的位置新建节点", async function () {
      const pane = frameDoc().querySelector(".react-flow__pane");
      await contextMenuOn(pane);
      await screenshot("ctx-pane");
      await menuSelect("new-node", "new-node-Method");
      const created = await waitFor(
        async () => (await graph()).nodes.find((n: any) => n.type === "Method"),
        { label: "task created" },
      );
      const position = (await graph()).layout.find((p: any) => p.nodeId === created.id);
      assert.isOk(position, "新节点有位置");
      await app().mutation.apply([{ kind: "node.delete", id: created.id }], {
        projectId,
      });
    });

    it("节点右键：新建子节点会连上包含关系", async function () {
      await contextMenuOn(await waitNode(id("child")));
      await screenshot("ctx-node");
      await menuSelect("add-child", "add-child-Method");
      const method = await waitFor(
        async () => (await graph()).nodes.find((n: any) => n.type === "Method"),
        { label: "method" },
      );
      const edge = (await graph()).edges.find((e: any) => e.targetId === method.id);
      assert.equal(edge.sourceId, id("child"));
      assert.equal(edge.type, "contains");
    });

    it("节点右键：修改类型", async function () {
      await contextMenuOn(await waitNode(id("child")));
      await menuSelect("change-type", "change-type-Method");
      await waitFor(
        async () =>
          (await graph()).nodes.find((n: any) => n.id === id("child")).type ===
          "Method",
        { label: "type" },
      );
    });

    it("关系右键：修改关系，再删除", async function () {
      this.timeout(150000);
      const edgeEl = await waitEdge(".react-flow__edge.rg-edge-contains");
      await contextMenuOn(edgeEl.querySelector("path") ?? edgeEl);
      await menuSelect("change-relation", "change-relation-derives");
      const edge = await waitFor(
        async () => (await graph()).edges.find((e: any) => e.sourceId === id("root")),
        { label: "edge" },
      );
      await waitFor(
        async () =>
          (await graph()).edges.find((e: any) => e.id === edge.id).type === "derives",
        { label: "relation changed" },
      );
      const derives = await waitEdge(".react-flow__edge.rg-edge-derives");
      await contextMenuOn(derives.querySelector("path") ?? derives);
      await menuSelect("delete");
      await waitFor(
        async () => !(await graph()).edges.some((e: any) => e.id === edge.id),
        {
          label: "edge deleted",
        },
      );
    });

    it("按 Esc 或点别处关闭菜单，不执行任何操作", async function () {
      const before = (await graph()).nodes.length;
      await contextMenuOn(frameDoc().querySelector(".react-flow__pane"));
      frameDoc().dispatchEvent(
        new (view().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }),
      );
      await waitFor(() => !byTestId("context-menu"), { label: "closed by escape" });
      await contextMenuOn(frameDoc().querySelector(".react-flow__pane"));
      frameDoc().body.dispatchEvent(
        new (view().MouseEvent)("mousedown", { bubbles: true }),
      );
      await waitFor(() => !byTestId("context-menu"), { label: "closed by click" });
      assert.equal((await graph()).nodes.length, before);
    });
  });

  describe("快捷键", function () {
    it("默认 Tab 给选中的节点新建子节点，Ctrl+Z 撤销", async function () {
      await click("view-mode-edit");
      await select("root");
      const count = (await graph()).nodes.length;
      press({ key: "Tab", code: "Tab" });
      await waitFor(async () => (await graph()).nodes.length === count + 1, {
        label: "child by Tab",
      });
      const titleEditor = frameDoc().querySelector(".rg-node-title-input");
      if (titleEditor) { titleEditor.dispatchEvent(new (view().KeyboardEvent)("keydown", { key: "Enter", code: "Enter", bubbles: true })); await Z().Promise.delay(100); }
      frameDoc().querySelector('[data-keyboard-region="canvas"]').focus();
      press({ key: "z", code: "KeyZ", ctrlKey: true });
      await waitFor(async () => (await graph()).nodes.length === count, {
        label: "undo",
      });
    });

    it("移动节点后 Ctrl+Z 撤销位置，Ctrl+Y 重做", async function () {
      const original = (await graph()).layout.find(
        (position: any) => position.nodeId === id("root"),
      );
      assert.isOk(original);
      const moved = { ...original, x: original.x + 60, y: original.y + 30 };
      await app().mutation.setLayout(projectId, [moved], { reason: "移动节点" });
      await waitFor(
        async () =>
          (await graph()).layout.find((p: any) => p.nodeId === id("root"))?.x ===
          moved.x,
        { label: "node moved" },
      );

      press({ key: "z", code: "KeyZ", ctrlKey: true });
      await waitFor(
        async () =>
          (await graph()).layout.find((p: any) => p.nodeId === id("root"))?.x ===
          original.x,
        { label: "position undone" },
      );

      press({ key: "y", code: "KeyY", ctrlKey: true });
      await waitFor(
        async () =>
          (await graph()).layout.find((p: any) => p.nodeId === id("root"))?.x ===
          moved.x,
        { label: "position redone" },
      );
      await app().mutation.undo(projectId);
    });

    it("在输入框里按键不触发快捷键", async function () {
      const count = (await graph()).nodes.length;
      const search = await waitTestId("node-search");
      search.focus();
      search.dispatchEvent(
        new (view().KeyboardEvent)("keydown", { key: "n", code: "KeyN", bubbles: true }),
      );
      await Z().Promise.delay(300);
      assert.equal((await graph()).nodes.length, count);
      search.blur();
    });

    it("在设置里改快捷键后，新组合生效、旧的不再生效", async function () {
      await click("open-settings");
      await click("settings-tab-advanced");
      await click("settings-select-group-shortcuts");
      const button = await waitTestId("shortcut-newNode");
      button.click();
      await waitFor(() => button.classList.contains("is-recording"), {
        label: "recording",
      });
      button.dispatchEvent(
        new (view().KeyboardEvent)("keydown", {
          key: "k",
          code: "KeyK",
          shiftKey: true,
          bubbles: true,
        }),
      );
      await waitFor(() => button.textContent === "Shift+K", { label: "recorded" });
      await screenshot("settings-shortcuts");
      (frameDoc().querySelector(".rg-modal-head button") as any).click();
      await waitFor(() => !byTestId("settings-dialog"), { label: "closed" });

      const count = (await graph()).nodes.length;
      frameDoc().body.focus();
      press({ key: "n", code: "KeyN" });
      await Z().Promise.delay(300);
      assert.equal((await graph()).nodes.length, count, "旧的 N 不再生效");
      press({ key: "K", code: "KeyK", shiftKey: true });
      await waitFor(async () => (await graph()).nodes.length === count + 1, {
        label: "new key works",
      });
    });

    it("重复的组合键会提示，并且都不执行", async function () {
      await click("open-settings");
      await click("settings-tab-advanced");
      await click("settings-select-group-shortcuts");
      const button = await waitTestId("shortcut-fitView");
      button.click();
      // 等进入录制状态再按键，否则按键事件到达时还没开始监听。
      await waitFor(() => button.classList.contains("is-recording"), {
        label: "recording",
      });
      button.dispatchEvent(
        new (view().KeyboardEvent)("keydown", {
          key: "K",
          code: "KeyK",
          shiftKey: true,
          bubbles: true,
        }),
      );
      await waitTestId("shortcut-conflict-newNode");
      (frameDoc().querySelector(".rg-modal-head button") as any).click();
      await waitFor(() => !byTestId("settings-dialog"), { label: "closed" });
      const count = (await graph()).nodes.length;
      press({ key: "K", code: "KeyK", shiftKey: true });
      await Z().Promise.delay(300);
      assert.equal((await graph()).nodes.length, count);
    });
  });

  describe("修改者标记", function () {
    const tagOf = (name: string) =>
      nodeEl(id(name))?.querySelector('[data-testid="editor-tag"]');

    it("本机修改显示用户名，AI 修改显示 AI", async function () {
      await waitFor(() => tagOf("root")?.dataset.editor === "human", {
        label: "human tag",
      });
      await app().mutation.apply(
        [{ kind: "node.update", id: id("root"), patch: { title: "AI 改过的总问题" } }],
        { projectId, origin: "ai", reason: "test" },
      );
      await waitFor(() => tagOf("root")?.dataset.editor === "ai", { label: "ai tag" });
      assert.equal(tagOf("root").textContent, "AI");
    });

    it("撤销 AI 的修改后，回到本机用户", async function () {
      await app().mutation.undo(projectId);
      await waitFor(() => tagOf("root")?.dataset.editor === "human", {
        label: "back to human",
      });
    });

    it("设置显示名后节点上显示这个名字", async function () {
      await click("open-settings");
      await click("settings-tab-appearance");
      await click("settings-select-group-user");
      const input = await waitTestId("user-name");
      const setter = Object.getOwnPropertyDescriptor(
        view().HTMLInputElement.prototype,
        "value",
      )!.set!;
      // 先聚焦，否则 blur 不触发；等 React 记下草稿后再离开输入框。
      input.focus();
      setter.call(input, "示例用户");
      input.dispatchEvent(new (view().Event)("input", { bubbles: true }));
      await Z().Promise.delay(100);
      input.dispatchEvent(new (view().FocusEvent)("focusout", { bubbles: true }));
      await waitFor(() => tagOf("root")?.textContent === "示例用户", {
        label: "name shown",
      });
    });

    it("可以只标 AI，或者都不显示", async function () {
      await click("settings-tab-appearance");
      await click("settings-select-group-nodes");
      const selectEl = await waitTestId("canvas-editor-badge");
      const setter = Object.getOwnPropertyDescriptor(
        view().HTMLSelectElement.prototype,
        "value",
      )!.set!;
      setter.call(selectEl, "aiOnly");
      selectEl.dispatchEvent(new (view().Event)("change", { bubbles: true }));
      await waitFor(() => !tagOf("root"), { label: "human tag hidden" });
      await screenshot("settings-editor-badge");
      setter.call(selectEl, "editor");
      selectEl.dispatchEvent(new (view().Event)("change", { bubbles: true }));
      await waitFor(() => tagOf("root"), { label: "shown again" });
      (frameDoc().querySelector(".rg-modal-head button") as any).click();
    });
  });

  describe("项目区右键菜单", function () {
    const projects = () => app().repository.listProjects();
    const projectButton = (pid: string) => waitTestId(`project-${pid}`);
    const typeAndEnter = (input: any, text: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        view().HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, text);
      input.dispatchEvent(new (view().Event)("input", { bubbles: true }));
    };

    it("顶栏只显示项目名，导出和删除不在顶栏", async function () {
      await waitFor(() => !byTestId("settings-dialog"), { label: "settings closed" });
      assert.isNull(byTestId("project-title").querySelector("input"));
      assert.isNull(byTestId("export-project"));
      assert.isNull(byTestId("delete-project"));
    });

    it("右键项目可以重命名，回车保存", async function () {
      await contextMenuOn(await projectButton(projectId));
      await screenshot("ctx-project");
      await menuSelect("project-rename");
      const input = await waitTestId("project-rename");
      typeAndEnter(input, "改过名的项目");
      await Z().Promise.delay(50);
      input.dispatchEvent(
        new (view().KeyboardEvent)("keydown", { key: "Enter", bubbles: true }),
      );
      await waitFor(
        async () =>
          (await projects()).find((p: any) => p.id === projectId)?.title ===
          "改过名的项目",
        {
          label: "renamed",
        },
      );
      await waitFor(() => byTestId("project-title")?.textContent === "改过名的项目", {
        label: "title shown",
      });
    });

    it("Esc 放弃改名", async function () {
      await contextMenuOn(await projectButton(projectId));
      await menuSelect("project-rename");
      const input = await waitTestId("project-rename");
      typeAndEnter(input, "不要的名字");
      input.dispatchEvent(
        new (view().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }),
      );
      await waitFor(() => !byTestId("project-rename"), { label: "editor closed" });
      assert.equal(
        (await projects()).find((p: any) => p.id === projectId)?.title,
        "改过名的项目",
      );
    });

    it("生成副本：新项目带“副本”，内容一样，并切换过去；右键删除副本", async function () {
      const count = (await graph()).nodes.length;
      await contextMenuOn(await projectButton(projectId));
      await menuSelect("project-duplicate");
      const copy: any = await waitFor(
        async () => (await projects()).find((p: any) => p.title === "改过名的项目 副本"),
        { label: "copy created" },
      );
      await waitFor(
        () => byTestId("project-title")?.textContent === "改过名的项目 副本",
        { label: "switched" },
      );
      assert.lengthOf((await app().repository.getGraph(copy.id)).nodes, count);

      await contextMenuOn(await projectButton(copy.id));
      await menuSelect("project-delete");
      await waitFor(async () => !(await projects()).some((p: any) => p.id === copy.id), {
        label: "deleted",
      });
      await waitTestId("deleted-projects");
    });

    it("名称留空时创建未命名项目，同时创建研究问题根节点", async function () {
      const section = await waitTestId("projects-section");
      await contextMenuOn(section.querySelector("h2"));
      await menuSelect("project-new");
      const input = await waitTestId("project-rename");
      typeAndEnter(input, "   ");
      const created: any = await waitFor(
        async () => (await projects()).find((p: any) => p.title === "未命名"),
        { label: "untitled project" },
      );
      const graph = await app().repository.getGraph(created.id);
      // “根节点”插件默认开启，新项目自动生成根节点。
      assert.equal(graph.nodes[0].type, "Question");
      assert.equal(graph.nodes[0].title, "未命名");
      await app().mutation.apply([{ kind: "project.delete", id: created.id }], {
        projectId: created.id,
      });
    });

    it("空白处右键新建项目，直接进入改名", async function () {
      const section = await waitTestId("projects-section");
      await contextMenuOn(section.querySelector("h2"));
      await menuSelect("project-new");
      const input = await waitTestId("project-rename");
      assert.equal(input.value, "未命名");
      typeAndEnter(input, "右键新建的项目");
      await Z().Promise.delay(50);
      input.dispatchEvent(new (view().FocusEvent)("focusout", { bubbles: true }));
      const created: any = await waitFor(
        async () => (await projects()).find((p: any) => p.title === "右键新建的项目"),
        { label: "created and renamed" },
      );
      await app().mutation.apply([{ kind: "project.delete", id: created.id }], {
        projectId: created.id,
      });
    });
  });
});
