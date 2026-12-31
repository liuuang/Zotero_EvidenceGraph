import { assert } from "chai";
import { Z, waitFor, win } from "../_helpers";
import {
  byTestId,
  click,
  fillAndCommit,
  frameDoc,
  nodeEl,
  openWorkbench,
  screenshot,
  seedGraph,
  waitEdge,
  waitNode,
  waitTestId,
} from "../p1/_ui";

/* 设置页：真实界面上的入口、AI 连接、聚焦强度、画布显示、颜色和开发设置。 */

describe("设置", function () {
  this.timeout(90000);

  const projectId = `settings-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;
  const SETTINGS_PREF = "extensions.zotero.researchgraph.ui.settings";
  const stored = () => JSON.parse(Z().Prefs.get(SETTINGS_PREF, true) || "{}");
  const view = () => frameDoc().defaultView;

  /** React 只认原生属性设置器改的值，直接赋值不会触发 onChange。 */
  const setValue = (el: any, value: string | number) => {
    const proto =
      el.tagName === "SELECT"
        ? view().HTMLSelectElement.prototype
        : el.tagName === "TEXTAREA"
          ? view().HTMLTextAreaElement.prototype
          : view().HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, String(value));
    el.dispatchEvent(
      new (view().Event)(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
    );
  };

  const openTab = async (name: string) => {
    if (!byTestId("settings-dialog")) await click("open-settings");
    await click(
      `settings-tab-${({ types: "nodes", canvas: "appearance", focus: "appearance", shortcuts: "advanced", dev: "advanced", ai: "advanced", interface: "advanced", json: "advanced", example: "advanced", evidence: "nodes" } as Record<string, string>)[name] ?? name}`,
    );
    if (name === "canvas") await click("settings-select-group-canvas");
    if (name === "focus") await click("settings-select-group-focus");
    if (name === "shortcuts") await click("settings-select-group-shortcuts");
    if (name === "dev") await click("settings-select-group-maintenance");
    if (name === "ai") await click("settings-select-group-ai");
    if (name === "interface") await click("settings-select-group-interface");
    if (name === "json") await click("settings-select-group-json");
    if (name === "example") await click("settings-select-group-example");
    if (name === "evidence") await click("settings-select-EvidenceRecord");
    if (name === "types") await click("settings-select-Idea");
    if (name === "relations") await click("settings-select-supports");
    await waitTestId(
      name === "example"
        ? "settings-example-group"
        : name === "interface"
          ? "settings-interface-group"
          : name === "json"
            ? "settings-json-group"
            : `settings-${name}`,
    );
  };
  const closeDialog = async () => {
    const close = frameDoc().querySelector(".rg-modal-head button");
    close?.click();
    await waitFor(() => !byTestId("settings-dialog"), { label: "settings closed" });
  };
  const opacity = (name: string) =>
    Number(nodeEl(id(name)).closest(".react-flow__node").style.opacity);

  before(async function () {
    const names = ["a", "b", "c", "d"];
    await seedGraph(
      projectId,
      names.map((name, index) => ({
        id: id(name),
        type: "Idea",
        title: `节点${name}`,
        x: index * 300,
        y: 0,
      })),
      names.slice(1).map((name, index) => ({
        source: id(names[index]!),
        target: id(name),
        type: "supports",
      })),
    );
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("a") });
    await waitNode(id("a"));
  });

  it("排版选项一致，悬停预览属于文献与证据插件", async () => {
    await openTab("canvas");
    await click("settings-select-group-canvas");
    const directions = await waitTestId("canvas-direction");
    assert.deepEqual([...directions.options].map((option: any) => option.value), ["linear", "visible", "auto", "vertical", "horizontal"]);
    setValue(directions, "visible");
    await waitFor(() => stored().canvas?.defaultDirection === "visible");
    await closeDialog();
    assert.include(byTestId("auto-layout").getAttribute("title"), "可见关系");
    await openTab("interface");
    assert.notExists(byTestId("dev-hover-preview"));
    await click("settings-tab-usage");
    await click("settings-select-plugin-paper");
    await click("settings-tab-nodes");
    await click("settings-select-EvidenceRecord");
    assert.exists(await waitTestId("dev-hover-preview"));
  });

  it("节点和关系列表可从右键菜单新建，底部不再显示新建按钮", async () => {
    for (const kind of ["nodes", "relations"]) {
      await click(`settings-tab-${kind}`);
      const catalog = await waitTestId(`settings-catalog-${kind}`);
      assert.notExists(byTestId(kind === "nodes" ? "custom-add" : "relation-add"));
      const key = kind === "nodes" ? "nodeTypes" : "relations";
      const beforeCount = stored()[key]?.custom?.length ?? 0;
      catalog.querySelector("aside").dispatchEvent(new (view().MouseEvent)("contextmenu", { bubbles: true, clientX: 140, clientY: 260 }));
      await click("ctx-catalog-create");
      await waitFor(() => stored()[key]?.custom?.length > beforeCount);
      const id = stored()[key].custom.at(-1).id;
      const item = await waitTestId(`settings-select-${id}`);
      item.dispatchEvent(new (view().MouseEvent)("contextmenu", { bubbles: true, clientX: 140, clientY: 260 }));
      await click("ctx-catalog-delete");
      await waitFor(() => !stored()[key].custom.some((item: any) => item.id === id));
    }
  });

  after(async function () {
    await closeDialog();
    Z().Prefs.clear(SETTINGS_PREF, true);
    await Z().ResearchGraph.hooks.mcp.disconnect();
    const before = frameDoc();
    before.defaultView.location.reload();
    await waitFor(() => frameDoc() !== before && frameDoc().querySelector(".rg-left"), {
      label: "reloaded",
    });
  });


  describe("入口", function () {
    it("工作台按钮能打开", async function () {
      await click("open-settings");
      await waitTestId("settings-dialog");
      await closeDialog();
      await waitFor(() => !byTestId("settings-dialog"), { label: "closed" });
    });

    it("Zotero 设置页走的 openSettings 能打开", async function () {
      Z().ResearchGraph.hooks.openSettings();
      await waitTestId("settings-dialog");
      await closeDialog();
      await waitFor(() => !byTestId("settings-dialog"), { label: "closed" });
    });

    it("Zotero 设置窗口里有 ResearchGraph 一页，按钮能打开设置", async function () {
      const pane = Z().PreferencePanes.pluginPanes.find(
        (candidate: any) => candidate.pluginID === "researchgraph@plugin.local",
      );
      assert.isOk(pane, "pane registered");
      const prefs = Z().Utilities.Internal.openPreferences(pane.id);
      try {
        const button: any = await waitFor(
          () => prefs.document?.getElementById("researchgraph-prefs-open"),
          { label: "prefs button", timeout: 30000 },
        );
        await prefs.document.l10n.translateFragment(button);
        await waitFor(() => button.getAttribute("label"), { label: "button label" });
        assert.include(button.getAttribute("label"), "ResearchGraph");
        button.doCommand();
        await waitTestId("settings-dialog");
      } finally {
        prefs.close();
      }
      await closeDialog();
      win().focus();
      await waitFor(() => !byTestId("settings-dialog"), { label: "closed" });
    });
  });

  describe("AI 连接", function () {
    it("连接后显示已开启和接口地址，页面拿不到令牌", async function () {
      await Z().ResearchGraph.hooks.mcp.disconnect();
      await openTab("ai");
      assert.equal(byTestId("ai-status").dataset.connected, "false");
      assert.isOk(byTestId("ai-clients-empty"));
      await click("ai-connect");
      await waitFor(() => byTestId("ai-status")?.dataset.connected === "true", {
        label: "connected",
      });
      const token = Z().ResearchGraph.hooks.mcp.token();
      assert.match(token, /^[0-9a-f]{64}$/);
      assert.include(
        byTestId("ai-url").textContent,
        `127.0.0.1:${Z().Server.port}/researchgraph/mcp`,
      );
      assert.notInclude(byTestId("settings-ai").textContent, token);
      await screenshot("settings-ai");
    });

    it("断开要点两次，断开后令牌失效", async function () {
      await click("ai-disconnect");
      assert.isOk(Z().ResearchGraph.hooks.mcp.token(), "第一次点击不应断开");
      await click("ai-disconnect");
      await waitFor(() => byTestId("ai-status")?.dataset.connected === "false", {
        label: "disconnected",
      });
      assert.equal(Z().ResearchGraph.hooks.mcp.token(), "");
      await closeDialog();
    });
  });

  describe("聚焦强度", function () {
    it("调整距离和最淡透明度后，画布立刻变化", async function () {
      await click("view-mode-read");
      await waitFor(() => opacity("a") === 1 && opacity("d") < 1, {
        label: "dimmed by default",
      });
      await openTab("focus");
      setValue(byTestId("focus-distance"), 1);
      setValue(byTestId("focus-opacity"), 0.5);
      await waitFor(() => opacity("b") === 0.5 && opacity("d") === 0.5, {
        label: "strength applied",
      });
      await screenshot("settings-focus");
    });

    it("设置被保存", async function () {
      await waitFor(
        () => stored().focus?.fadeDistance === 1 && stored().focus?.minOpacity === 0.5,
        {
          label: "saved",
        },
      );
    });

    it("预览的层数跟着距离变化", async function () {
      setValue(byTestId("focus-distance"), 3);
      await waitFor(() => byTestId("focus-preview").children.length === 5, {
        label: "preview",
      });
    });

    it("关闭后不再渐隐，重新打开恢复", async function () {
      byTestId("focus-enabled").click();
      await waitFor(
        () => nodeEl(id("d")).closest(".react-flow__node").style.opacity === "",
        {
          label: "fade off",
        },
      );
      byTestId("focus-enabled").click();
      await waitFor(() => opacity("d") < 1, { label: "fade on" });
    });
  });

  describe("画布和颜色", function () {
    it("关闭小地图和关系名称", async function () {
      this.timeout(150000);
      await waitEdge(".react-flow__edge");
      await openTab("canvas");
      assert.isOk(frameDoc().querySelector(".react-flow__minimap"));
      assert.isOk(frameDoc().querySelector(".react-flow__edge-text"));
      byTestId("canvas-minimap").click();
      await click("settings-select-group-edges");
      byTestId("canvas-labels").click();
      await waitFor(
        () =>
          !frameDoc().querySelector(".react-flow__minimap") &&
          !frameDoc().querySelector(".react-flow__edge-text"),
        { label: "hidden" },
      );
    });

    it("改线型和线宽", async function () {
      const pathOf = () =>
        frameDoc().querySelector(".react-flow__edge path.react-flow__edge-path");
      const curved = pathOf().getAttribute("d");
      assert.include(curved, "C");
      setValue(byTestId("canvas-edge-style"), "straight");
      await waitFor(() => !pathOf().getAttribute("d").includes("C"), {
        label: "straight",
      });
      setValue(byTestId("canvas-edge-width"), 4);
      await waitFor(() => parseFloat(pathOf().style.strokeWidth) === 4, {
        label: `width (now ${pathOf().style.strokeWidth})`,
      });
    });

    it("改节点边上色段的粗细", async function () {
      await click("settings-select-group-nodes");
      setValue(byTestId("canvas-segment-width"), 8);
      await waitFor(
        () => {
          const side = frameDoc().querySelector(".rg-side-right");
          return (
            side &&
            Math.round(side.getBoundingClientRect().width) > 0 &&
            frameDoc()
              .querySelector(".rg-app")
              .style.getPropertyValue("--rg-segment-width") === "8px"
          );
        },
        { label: "segment width" },
      );
    });

    it("改关系颜色，连线和色段都跟着变", async function () {
      await openTab("relations");
      setValue(byTestId("color-relation-supports"), "#112233");
      await waitFor(
        () =>
          frameDoc().querySelector(".rg-edge-supports path.react-flow__edge-path")?.style
            .stroke === "rgb(17, 34, 51)",
        { label: "edge color" },
      );
      const segment = frameDoc().querySelector('[data-relation="supports"]');
      assert.equal(segment.style.background, "rgb(17, 34, 51)");
    });

    it("改节点类型颜色", async function () {
      // 类型颜色已移到“节点类型”页，和名称、说明放在一起。
      await openTab("types");
      setValue(byTestId("color-type-Idea"), "#445566");
      await waitFor(
        () =>
          view()
            .getComputedStyle(
              nodeEl(id("a")).querySelector(".rg-node") ?? nodeEl(id("a")),
            )
            .getPropertyValue("--rg-node-color")
            .trim() === "#445566",
        { label: "type color" },
      );
      await screenshot("settings-colors");
    });

    it("节点详情随列表切换，分组与使用数显示在左侧", async () => {
      await openTab("types");
      await waitTestId("type-description-Idea");
      assert.isNull(byTestId("expand-Idea"));
      assert.isTrue(
        byTestId("types-group-ordinary").contains(byTestId("settings-select-Idea")),
      );
      assert.isTrue(
        byTestId("types-group-root").contains(byTestId("settings-select-Question")),
      );
      await click("settings-select-EvidenceRecord");
      await waitTestId("evidence-mode");
      assert.isTrue(byTestId("settings-node-group").disabled);
      await click("settings-tab-usage");
      await click("settings-select-plugin-paper");
      await waitTestId("feature-paper");
      const before = JSON.stringify(stored().evidence);
      await click("feature-paper");
      await waitFor(() => stored().disabledSpecialTypes.includes("paper"), {
        label: "feature disabled saved",
      });
      assert.equal(JSON.stringify(stored().evidence), before);
      await click("feature-paper");
      await click("settings-tab-nodes");
      await click("settings-select-EvidenceRecord");
      await screenshot("settings-catalog-nodes");
    });
    it("关系详情和引用保护，方向只在外观出现", async () => {
      await openTab("relations");
      await click("settings-select-cites");
      await waitTestId("relation-description-cites");
      assert.isNull(byTestId("relation-delete-cites"));
      assert.isNull(byTestId("relation-contains-direction"));
      await click("settings-select-contains");
      await waitTestId("relation-description-contains");
      await screenshot("settings-catalog-relations");
    });
    it("搜索跳转到选项并高亮，单项恢复不影响其他选项", async () => {
      await openTab("canvas");
      const old = byTestId("canvas-minimap").checked;
      await click("settings-select-group-edges");
      setValue(byTestId("canvas-edge-width"), "4");
      await waitTestId("setting-reset-canvas-edge-width");
      setValue(byTestId("settings-search"), "线宽");
      const results = await waitTestId("settings-search-results");
      assert.isAbove(results.querySelectorAll("button").length, 0);
      results.querySelector("button").click();
      await waitTestId("canvas-edge-width");
      assert.include(
        frameDoc().querySelector('[data-setting-id="canvas-edge-width"]').style.outline,
        "2px",
      );
      await click("setting-reset-canvas-edge-width");
      await waitFor(() => !byTestId("setting-reset-canvas-edge-width"), {
        label: "default restored",
      });
      await click("settings-select-group-canvas");
      assert.equal(byTestId("canvas-minimap").checked, old);
      await screenshot("settings-search-defaults");
    });

    it("关系可以改名，画布上的关系名跟着变", async function () {
      // 前面的用例关掉了关系名称，先打开。
      await openTab("canvas");
      await click("settings-select-group-edges");
      const labels = await waitTestId("canvas-labels");
      if (!labels.checked) labels.click();
      await openTab("relations");
      await fillAndCommit("relation-label-supports", "佐证");
      await waitFor(
        () =>
          [...frameDoc().querySelectorAll(".rg-edge-label")].some(
            (el: any) => el.textContent === "佐证",
          ),
        { label: "renamed relation on canvas" },
      );
      await waitTestId("relation-description-supports");
    });

    it("恢复关系的默认名称和颜色", async function () {
      await openTab("relations");
      await click("setting-reset-color-relation-supports");
      await click("setting-reset-relation-label-supports");
      await waitFor(
        () =>
          frameDoc().querySelector(".rg-edge-supports path.react-flow__edge-path")?.style
            .stroke === "rgb(89, 161, 79)",
        { label: "default color" },
      );
      await waitFor(
        () =>
          ![...frameDoc().querySelectorAll(".rg-edge-label")].some(
            (el: any) => el.textContent === "佐证",
          ),
        { label: "default name" },
      );
    });
  });

  describe("默认教程", function () {
    it("完整恢复教程并导入 PDF，删除后可以再次恢复且复用附件", async function () {
      const api = Z().ResearchGraph.app.handlers;
      const tutorialId = await api.restoreExample();
      const graph = await Z().ResearchGraph.app.repository.getGraph(tutorialId);
      assert.equal(graph.project.title, "默认项目");
      assert.sameMembers([...new Set(graph.nodes.map((node: any) => node.type))], ["Question", "Idea", "Method", "Paper", "EvidenceRecord"]);
      assert.equal(
        graph.nodes.find((node: any) => node.type === "Question").title,
        "研究问题：怎样把研究思路整理成一条主线？",
      );
      assert.equal(graph.evidence.length, 1);
      const first = graph.evidence[0];
      assert.isString(first.attachmentKey);
      const health = await Z().ResearchGraph.app.adapter.checkSource({
        paper: { library: first.library, itemKey: first.itemKey },
        attachmentKey: first.attachmentKey,
      });
      assert.equal(health.status, "ok");
      const locator = {
        paper: { library: first.library, itemKey: first.itemKey },
        attachmentKey: first.attachmentKey,
        pageIndex: first.pageIndex,
      };
      assert.deepEqual(await Z().ResearchGraph.app.adapter.openSource(locator), {
        status: "opened",
        via: "page",
      });
      await openWorkbench();
      await Z().ResearchGraph.app.mutation.apply(
        [{ kind: "project.delete", id: tutorialId }],
        { projectId: tutorialId },
      );
      assert.isNull(await api.initializeExample(), "主动删除后不能自动反复生成教程");
      await openTab("example");
      await click("dev-restore-example");
      await waitFor(() => !byTestId("settings-dialog"), { label: "tutorial restored" });
      const restored = await waitFor(
        async () =>
          (await Z().ResearchGraph.app.repository.listProjects()).find(
            (p: any) => p.title === "默认项目" && p.id !== tutorialId,
          ),
        { label: "new tutorial" },
      );
      const restoredGraph = await Z().ResearchGraph.app.repository.getGraph(restored.id);
      assert.equal(restoredGraph.evidence[0].attachmentKey, first.attachmentKey);
      await screenshot("tutorial-default-project");
      await Z().ResearchGraph.app.mutation.apply(
        [{ kind: "project.delete", id: restored.id }],
        { projectId: restored.id },
      );
      Z().ResearchGraph.hooks.dispatch({
        type: "focusNode",
        projectId: projectId,
        nodeId: id("a"),
      });
    });
  });

  describe("开发设置", function () {
    it("显示版本和路径信息，不含令牌", async function () {
      await Z().ResearchGraph.hooks.mcp.connect();
      await openTab("dev");
      const info = await waitTestId("dev-info");
      assert.include(info.textContent, String(Z().version));
      assert.include(info.textContent, "researchgraph.sqlite");
      assert.equal(
        (await waitTestId("plugin-update-button")).textContent,
        "检查更新",
      );
      assert.notInclude(
        byTestId("settings-dev").textContent,
        Z().ResearchGraph.hooks.mcp.token(),
      );
      await screenshot("settings-dev");
      await Z().ResearchGraph.hooks.mcp.disconnect();
    });

    it("打开后详情里显示对象 ID", async function () {
      await openTab("interface");
      assert.isNull(byTestId("dev-id"));
      byTestId("dev-show-ids").click();
      await waitFor(() => byTestId("dev-id")?.textContent === id("a"), {
        label: "id shown",
      });
    });

    it("隐藏说明后，设置页和面板里的说明文字都不显示，关掉后回来", async function () {
      await openTab("interface");
      const hints = () => frameDoc().querySelectorAll("[data-hint]").length;
      await waitFor(() => hints() > 0, { label: "hints shown" });
      byTestId("dev-hide-hints").click();
      await waitFor(() => hints() === 0, { label: "hints hidden" });
      byTestId("dev-hide-hints").click();
      await waitFor(() => hints() > 0, { label: "hints back" });
    });

    it("自由设置：写错时报出具体的项，不应用", async function () {
      await openTab("json");
      const before = stored().focus.fadeDistance;
      setValue(byTestId("settings-json"), '{"focus":{"fadeDistance":99},"nope":1}');
      await click("settings-json-apply");
      const message = await waitTestId("settings-json-message");
      assert.include(message.textContent, "focus.fadeDistance");
      assert.include(message.textContent, "nope");
      await Z().Promise.delay(300);
      assert.equal(stored().focus.fadeDistance, before);

      setValue(byTestId("settings-json"), "{oops");
      await click("settings-json-apply");
      await waitFor(
        () => byTestId("settings-json-message")?.textContent.includes("JSON"),
        {
          label: "syntax",
        },
      );
    });

    it("自由设置：写对时应用，缺少的项用默认值", async function () {
      await openTab("json");
      setValue(
        byTestId("settings-json"),
        '{"focus":{"fadeDistance":2,"minOpacity":0.25}}',
      );
      await click("settings-json-apply");
      await waitFor(() => stored().focus?.minOpacity === 0.25, { label: "applied" });
      assert.isTrue(stored().canvas.minimap, "没写的项回到默认值");
    });

    it("重新加载工作台后，设置还在", async function () {
      await closeDialog();
      const before = frameDoc();
      before.defaultView.location.reload();
      await waitFor(() => frameDoc() !== before && nodeEl(id("a")), {
        label: "reloaded",
      });
      Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("a") });
      await waitFor(() => opacity("c") === 0.25, { label: "restored strength" });
    });

    it("恢复全部默认设置要点两次", async function () {
      await openTab("json");
      await click("settings-reset-all");
      await Z().Promise.delay(300);
      assert.equal(stored().focus.minOpacity, 0.25, "第一次点击不应恢复");
      await click("settings-reset-all");
      await waitFor(() => stored().focus?.minOpacity === 0.05, { label: "reset" });
    });
  });
});
