import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app,
  byTestId,
  click,
  frameDoc,
  nodeEl,
  openWorkbench,
  screenshot,
  seedGraph,
  waitEdge,
  waitNode,
} from "../p1/_ui";

/* 工作台显示：面板拖动调整尺寸、选中节点后按关系距离渐隐。 */

describe("工作台显示", function () {
  this.timeout(90000);

  const projectId = `workspace-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;

  before(async function () {
    const names = ["a", "b", "c", "d", "e", "f"];
    await seedGraph(
      projectId,
      [
        ...names.map((name, index) => ({
          id: id(name),
          type: "Idea",
          title: `节点${name}`,
          x: index * 300,
          y: 0,
        })),
        { id: id("alone"), type: "Method", title: "不相连", x: 0, y: 300 },
      ],
      names.slice(1).map((name, index) => ({
        source: id(names[index]!),
        target: id(name),
        type: "informs",
      })),
    );
    // 项目区拖动和 Ctrl+A 需要足够条目，使独立运行也覆盖可滚动列表。
    for (let index = 0; index < 8; index++) {
      const fixtureId = `${projectId}-list-${index}`;
      await app().mutation.apply([{kind:"project.create",value:{id:fixtureId,title:`项目列表夹具 ${index+1}`}}], {projectId:fixtureId});
    }
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("a") });
    await waitNode(id("a"));
  });

  describe("面板拖动", function () {
    const width = (selector: string) =>
      frameDoc().querySelector(selector).getBoundingClientRect().width;
    const height = (selector: string) =>
      frameDoc().querySelector(selector).getBoundingClientRect().height;

    const drag = (testId: string, dx: number, dy: number) => {
      const handle = byTestId(testId);
      const view = frameDoc().defaultView;
      const rect = handle.getBoundingClientRect();
      const at = (x: number, y: number, button = 0) => ({
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        button,
        clientX: x,
        clientY: y,
      });
      const x = rect.left + 1;
      const y = rect.top + 1;
      handle.dispatchEvent(new view.PointerEvent("pointerdown", at(x, y)));
      handle.dispatchEvent(new view.PointerEvent("pointermove", at(x + dx, y + dy)));
      handle.dispatchEvent(new view.PointerEvent("pointerup", at(x + dx, y + dy)));
    };

    const stored = () =>
      JSON.parse(
        Z().Prefs.get("extensions.zotero.researchgraph.ui.panelSizes", true) || "{}",
      );

    const resets = [
      "splitter-left",
      "splitter-right",
      "splitter-projects",
      "splitter-toolbar",
    ];
    after(function () {
      for (const testId of resets) {
        byTestId(testId).dispatchEvent(
          new (frameDoc().defaultView.MouseEvent)("dblclick", { bubbles: true }),
        );
      }
    });

    it("向右拖左边的分隔条，左栏变宽、画布变窄", async function () {
      const left = width(".rg-left");
      const center = width(".rg-center");
      drag("splitter-left", 60, 0);
      await waitFor(() => Math.abs(width(".rg-left") - (left + 60)) <= 1, {
        label: "left wider",
      });
      assert.isBelow(width(".rg-center"), center);
    });

    it("向左拖右边的分隔条，右栏变宽", async function () {
      // 与生产布局相同，窗口较窄时侧栏最多占 40%，不能要求超出上限的宽度。
      byTestId("splitter-right").dispatchEvent(
        new (frameDoc().defaultView.MouseEvent)("dblclick", { bubbles: true }),
      );
      await waitFor(() => stored().right === undefined, { label: "right default saved" });
      const right = width(".rg-right");
      const expected = Math.min(right + 50, width(".rg-app") * 0.4);
      assert.isAbove(expected, right, "默认布局下应有拖宽的空间");
      drag("splitter-right", -50, 0);
      await waitFor(() => Math.abs(width(".rg-right") - expected) <= 1, {
        label: "right wider (within 40% limit)",
      });
    });

    it("上下拖动调整项目区和工具栏的高度", async function () {
      const projects = height(".rg-left-projects");
      // 往小拖：完整回归时项目很多，项目区可能已经到了高度上限。
      drag("splitter-projects", 0, -40);
      await waitFor(() => Math.abs(height(".rg-left-projects") - (projects - 40)) <= 1, {
        label: "projects shorter",
      });
      const toolbar = height(".rg-toolbar");
      const stage = height(".rg-stage");
      drag("splitter-toolbar", 0, 30);
      await waitFor(() => Math.abs(height(".rg-toolbar") - (toolbar + 30)) <= 1, {
        label: "toolbar taller",
      });
      assert.isBelow(height(".rg-stage"), stage);
    });

    it("重新加载工作台后，尺寸和当前项目都恢复", async function () {
      await waitFor(() => stored().left > 0 && stored().toolbar > 0, { label: "stored" });
      const left = stored().left;
      assert.equal(
        Z().Prefs.get("extensions.zotero.researchgraph.ui.lastProject", true),
        projectId,
      );
      const before = frameDoc();
      before.defaultView.location.reload();
      // reload 是异步的：要等到新文档出现，否则读到的还是旧页面。
      await waitFor(() => frameDoc() !== before && frameDoc().querySelector(".rg-left"), {
        label: "reloaded",
      });
      await waitFor(() => Math.abs(width(".rg-left") - left) <= 1, {
        label: "left restored",
      });
      await waitNode(id("a"));
    });

    it("拖到左右边缘时侧栏完全隐藏，双击可以恢复", async function () {
      drag("splitter-left", -5000, 0);
      drag("splitter-right", 5000, 0);
      await waitFor(
        () => width(".rg-left") === 0 && width(".rg-right") === 0,
        { label: "side panels collapsed" },
      );
      byTestId("splitter-left").dispatchEvent(
        new (frameDoc().defaultView.MouseEvent)("dblclick", { bubbles: true }),
      );
      byTestId("splitter-right").dispatchEvent(
        new (frameDoc().defaultView.MouseEvent)("dblclick", { bubbles: true }),
      );
      await waitFor(
        () => width(".rg-left") > 0 && width(".rg-right") > 0,
        { label: "side panels restored" },
      );
    });

    it("拖得再远也不会把画布挤没", async function () {
      drag("splitter-left", 5000, 0);
      drag("splitter-right", -5000, 0);
      await waitFor(() => stored().left === 700, { label: "extreme width persisted" });
      assert.equal(
        stored().left,
        700,
        `stored=${JSON.stringify(stored())} left=${width(".rg-left")} center=${width(".rg-center")} style=${frameDoc().querySelector(".rg-app").getAttribute("style")}`,
      );
      assert.isAbove(width(".rg-center"), 50);
      await screenshot("workspace-panels-extreme");
    });

    it("双击恢复默认", async function () {
      byTestId("splitter-left").dispatchEvent(
        new (frameDoc().defaultView.MouseEvent)("dblclick", { bubbles: true }),
      );
      await waitFor(() => stored().left === undefined, { label: "left reset" });
    });
  });

  describe("聚焦渐隐", function () {
    const opacity = (name: string) =>
      Number(nodeEl(id(name)).closest(".react-flow__node").style.opacity);
    const select = (name: string) =>
      Z().ResearchGraph.hooks.dispatch({
        type: "focusNode",
        projectId,
        nodeId: id(name),
      });

    it("从选中节点起逐级变淡，不相连的接近透明", async function () {
      await click("view-mode-read");
      select("a");
      await waitFor(() => opacity("a") === 1 && opacity("b") < 1, { label: "dimmed" });
      const chain = ["a", "b", "c", "d", "e"].map(opacity);
      for (let i = 1; i < 3; i++) {
        assert.isBelow(chain[i]!, chain[i - 1]!, `level ${i}: ${chain}`);
      }
      assert.deepEqual(chain.slice(2), [0.05, 0.05, 0.05]);
      assert.equal(opacity("f"), 0.05);
      assert.equal(opacity("alone"), 0.05);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await screenshot("workspace-focus");
    });

    it("连线和两端中更远的节点同级", async function () {
      this.timeout(150000);
      await waitEdge(".rg-edge-group");
      await waitFor(() => frameDoc().querySelectorAll(".rg-edge-group").length === 5, {
        label: "all edges",
        timeout: frameDoc().visibilityState === "hidden" ? 120000 : 15000,
      });
      const groups = [...frameDoc().querySelectorAll(".rg-edge-group")].map((g: any) =>
        Number(g.style.opacity),
      );
      // 默认 2 级到最淡：连着 a 的线是第 1 级，最远的线是最淡的一级。
      assert.closeTo(Math.max(...groups), 0.525, 0.001);
      assert.closeTo(Math.min(...groups), 0.05, 0.001);
    });

    it("默认保持节点颜色与亮度", function () {
      const filter = nodeEl(id("alone")).closest(".react-flow__node").style.filter;
      assert.equal(filter, "");
      assert.equal(nodeEl(id("a")).closest(".react-flow__node").style.filter, "");
    });

    it("换一个节点，距离重新计算", async function () {
      select("d");
      await waitFor(() => opacity("d") === 1 && opacity("a") < opacity("c"), {
        label: "refocus",
      });
    });

    it("取消选中后全部恢复", async function () {
      const pane = frameDoc().querySelector(".react-flow__pane");
      const view = frameDoc().defaultView;
      const rect = pane.getBoundingClientRect();
      const options = { bubbles: true, cancelable:true, view, button:0, clientX: rect.left + 3, clientY: rect.top + 3 };
      const capture = pane.setPointerCapture, release = pane.releasePointerCapture;
      pane.setPointerCapture = () => undefined;
      pane.releasePointerCapture = () => undefined;
      pane.dispatchEvent(new view.PointerEvent("pointerdown", { ...options, buttons:1, pointerId:1, pointerType:"mouse", isPrimary:true }));
      pane.dispatchEvent(new view.PointerEvent("pointerup", { ...options, buttons:0, pointerId:1, pointerType:"mouse", isPrimary:true }));
      pane.setPointerCapture = capture;
      pane.releasePointerCapture = release;
      for (const type of ["mousedown", "mouseup", "click"]) {
        pane.dispatchEvent(new view.MouseEvent(type, options));
      }
      await waitFor(
        () => nodeEl(id("alone")).closest(".react-flow__node").style.opacity === "",
        {
          label: "restored",
        },
      );
    });
  });

  describe("条目区域键盘操作", function () {
    const ctrlA = (element: HTMLElement) => {
      const view = frameDoc().defaultView;
      element.focus();
      element.dispatchEvent(
        new (view.KeyboardEvent)("keydown", {
          key: "a",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    };

    it("项目区 Ctrl+A 选中全部项目条目", async function () {
      const projects = [...frameDoc().querySelectorAll<HTMLElement>("[data-testid^='project-']")]
        .filter((item) => item.matches("[data-keyboard-item]"));
      assert.isAbove(projects.length, 1, "测试库中至少应有两个项目");
      ctrlA(projects[0]!);
      await waitFor(() => projects.every((project) => project.getAttribute("aria-selected") === "true"), { label: "projects selected" });
    });

    it("目录和画布 Ctrl+A 都会全选当前节点", async function () {
      const directory = byTestId(`directory-node-${id("a")}`);
      ctrlA(directory);
      await waitFor(() => frameDoc().querySelector(".rg-right .rg-panel-body")?.textContent.includes("7"), {
        label: "directory select all",
      });

      const canvas = frameDoc().querySelector<HTMLElement>(
        '[data-keyboard-region="canvas"]',
      )!;
      ctrlA(canvas);
      await waitFor(() => frameDoc().querySelector(".rg-right .rg-panel-body")?.textContent.includes("7"), {
        label: "canvas select all",
      });
    });

    it("图层区 Ctrl+A 进入全部图层多选", async function () {
      const layer = frameDoc().querySelector<HTMLElement>(
        '[data-keyboard-region="layers"] [data-keyboard-item]',
      )!;
      ctrlA(layer);
      await waitFor(() => byTestId("layer-show-overview").className.includes("is-active"), { label: "all layers selected" });
    });
  });
});
