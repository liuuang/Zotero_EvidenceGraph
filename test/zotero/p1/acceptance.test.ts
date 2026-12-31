import { assert } from "chai";
import { config } from "../../../package.json";
import {
  Z,
  createGroup,
  createPaper,
  flushNotes,
  minimalPdf,
  note,
  waitFor,
  win,
} from "../_helpers";
import {
  addon,
  app,
  TAB_ID,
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
  selectLibraryTab,
  selectWorkbenchTab,
  setValue,
  waitNode,
  waitTestId,
} from "./_ui";

/**
 * P1 验收闭环（PRD 第 13 节）：
 * 创建研究节点 → 关联多篇 Zotero 文献 → 点击节点批量定位 → 打开 PDF 标注 → 保存证据 → 回到节点查看来源。
 * 全程通过工作台的真实 DOM 和消息桥操作，每一步都回到数据库核对。
 */
describe("P1 验收闭环", function () {
  this.timeout(120000);

  const PROJECT_TITLE = "示例研究：风险识别与干预";
  const graph = () => app().repository.getGraph(projectId);
  let projectId: string;
  let rootId: string;
  let topicId: string;

  let paperA: any;
  let paperB: any;
  let groupPaper: any;
  let groupKey: string;
  let trashedPaper: any;
  let attachment: any;
  let annotation: any;
  let reader: any;

  const SETTINGS_PREF = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  const IOUtils = () => (globalThis as any).IOUtils;
  const pdf = async (name: string, parent: any, pages = 3) => {
    const path = PathUtils.join(Z().getTempDirectory().path, `${name}.pdf`);
    await IOUtils().write(path, minimalPdf(pages));
    return Z().Attachments.importFromFile({ file: path, parentItemID: parent.id });
  };
  const addAnnotation = async (att: any, pageIndex: number, text: string) => {
    const item = new (Z().Item)("annotation");
    item.libraryID = att.libraryID;
    item.parentID = att.id;
    item.annotationType = "highlight";
    item.annotationColor = "#ffd400";
    item.annotationText = text;
    item.annotationComment = "";
    item.annotationPageLabel = String(pageIndex + 1);
    item.annotationSortIndex = `${String(pageIndex).padStart(5, "0")}|000000|00000`;
    item.annotationPosition = JSON.stringify({ pageIndex, rects: [[72, 700, 300, 724]] });
    await item.saveTx();
    return item;
  };
  const closeReaders = () => {
    for (const tab of [...win().Zotero_Tabs._tabs]) {
      if (tab.type === "reader") win().Zotero_Tabs.close(tab.id);
    }
  };

  before(async function () {
    paperA = await createPaper("风险评估研究 A");
    paperB = await createPaper("风险评估研究 B");
    const group = await createGroup("P1 群组库");
    groupKey = `g:${group.id}`;
    groupPaper = await createPaper("群组库里的研究", group.libraryID);
    trashedPaper = await createPaper("回收站里的研究");
    attachment = await pdf("p1-main", paperA, 3);
    annotation = await addAnnotation(attachment, 1, "定量结果：敏感度 0.82");
    // 这组用例从“新项目自带根节点”开始，需要打开默认关闭的“根节点与层级”插件。
    originalSettings = Z().Prefs.get(SETTINGS_PREF, true);
    const current = JSON.parse(typeof originalSettings === "string" ? originalSettings : "{}");
    Z().Prefs.set(
      SETTINGS_PREF,
      JSON.stringify({ ...current, enabledFeatures: ["structure", "root"], canvas: { ...current.canvas, showHierarchyEdges: true } }),
      true,
    );
    await closeWorkbench();
    await openWorkbench();
  });

  after(async function () {
    if (typeof originalSettings === "string") Z().Prefs.set(SETTINGS_PREF, originalSettings, true);
    else Z().Prefs.clear(SETTINGS_PREF, true);
    closeReaders();
    await flushNotes();
  });

  describe("M5 工作台与思维导图", function () {
    it("新建项目时自动生成研究问题根节点", async function () {
      const section = await waitTestId("projects-section");
      await contextMenuOn(section.querySelector("h2"));
      await menuSelect("project-new");
      await fillAndCommit("project-rename", PROJECT_TITLE);
      const row: any = await waitFor(
        async () =>
          (await app().repository.listProjects()).find(
            (p: any) => p.title === PROJECT_TITLE,
          ),
        { label: "project row" },
      );
      projectId = row.id;
      const { nodes } = await graph();
      assert.lengthOf(nodes, 1);
      assert.strictEqual(nodes[0].type, "Question");
      rootId = nodes[0].id;
      await waitNode(rootId);
    });

    it("节点文字可读，界面文案已本地化", async function () {
      const w = frameWindow();
      const inner = nodeEl(rootId).querySelector(".rg-node");
      const style = w.getComputedStyle(inner);
      assert.notStrictEqual(style.color, style.backgroundColor);
      const text = frameDoc().body.textContent;
      assert.notMatch(
        text,
        /\b(action|label|tab|section)-[a-z-]+\b/,
        "不能出现未翻译的键",
      );
      assert.match(byTestId("tab-detail").textContent, /\S/);
    });

    it("添加子节点时同时创建 contains 关系", async function () {
      await waitNode(rootId);
      await openNodeFromDirectory((await graph()).nodes.find((n: any) => n.id === rootId).title);
      // 新建子节点在节点的右键菜单里。
      await contextMenuOn(await waitNode(rootId));
      await menuSelect("add-child", "add-child-Idea");
      const child: any = await waitFor(
        async () => (await graph()).nodes.find((n: any) => n.id !== rootId),
        { label: "child node" },
      );
      topicId = child.id;
      await waitNode(topicId);
      await openNodeFromDirectory(child.title);
      const { edges } = await graph();
      assert.lengthOf(edges, 1);
      assert.deepInclude(edges[0], {
        sourceId: rootId,
        targetId: topicId,
        type: "contains",
      });
      await waitFor(() => frameDoc().querySelector(".react-flow__edge"), {
        label: "edge drawn",
      });
    });

    it("编辑标题、类型、状态后写入数据库", async function () {
      await waitFor(() => byTestId("node-title"), { label: "panel" });
      await fillAndCommit("node-title", "风险评估证据");
      await waitFor(
        async () =>
          (await graph()).nodes.find((n: any) => n.id === topicId).title ===
          "风险评估证据",
        { label: "title saved" },
      );
      setValue(await waitTestId("node-type"), "Method");
      await waitFor(
        async () =>
          (await graph()).nodes.find((n: any) => n.id === topicId).type ===
          "Method",
        { label: "type saved" },
      );
      await waitFor(() => nodeEl(topicId).querySelector(".rg-type-Method"), {
        label: "node restyled",
      });
    });

    it("撤销和重做都同步到数据库和画布", async function () {
      await click("undo");
      await waitFor(
        async () =>
          (await graph()).nodes.find((n: any) => n.id === topicId).type === "Idea",
        { label: "undo saved" },
      );
      await click("redo");
      await waitFor(
        async () =>
          (await graph()).nodes.find((n: any) => n.id === topicId).type ===
          "Method",
        { label: "redo saved" },
      );
    });

    it("拖动节点后位置写入数据库，并可撤销、重做", async function () {
      const w = frameWindow();
      const node = nodeEl(topicId);
      const r = node.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const event = (type: string, cx: number, cy: number, buttons: number) =>
        new w.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: w,
          clientX: cx,
          clientY: cy,
          button: 0,
          buttons,
        });
      const before = (await app().repository.getLayout(projectId)).find(
        (p: any) => p.nodeId === topicId,
      );
      node.dispatchEvent(event("mousedown", x, y, 1));
      for (let i = 1; i <= 5; i++) {
        w.dispatchEvent(event("mousemove", x + i * 30, y + i * 20, 1));
        await Z().Promise.delay(30);
      }
      w.dispatchEvent(event("mouseup", x + 150, y + 100, 0));
      const after: any = await waitFor(
        async () => {
          const row = (await app().repository.getLayout(projectId)).find(
            (p: any) => p.nodeId === topicId,
          );
          return row && row.x !== before.x ? row : null;
        },
        { label: "position saved" },
      );
      note("p1.drag", { before, after });
      assert.notStrictEqual(after.y, before.y);

      const key = (name: "z" | "y") =>
        w.document.body.dispatchEvent(
          new w.KeyboardEvent("keydown", {
            key: name,
            code: `Key${name.toUpperCase()}`,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      key("z");
      await waitFor(
        async () =>
          (await app().repository.getLayout(projectId)).find(
            (position: any) => position.nodeId === topicId,
          )?.x === before.x,
        { label: "dragged position undone" },
      );
      key("y");
      await waitFor(
        async () =>
          (await app().repository.getLayout(projectId)).find(
            (position: any) => position.nodeId === topicId,
          )?.x === after.x,
        { label: "dragged position redone" },
      );
    });

    it("关闭再打开工作台，节点、关系、位置都不丢", async function () {
      const layoutBefore = await app().repository.getLayout(projectId);
      const savedPosition = layoutBefore.find((position: any) => position.nodeId === topicId);
      const renderedPosition = () => {
        const values = nodeEl(topicId)?.style.transform.match(/-?[\d.]+/g)?.map(Number);
        return values && Math.abs(values[0] - savedPosition.x) < 0.01 && Math.abs(values[1] - savedPosition.y) < 0.01;
      };
      await waitFor(renderedPosition, { label: "redo rendered before reopening" });
      await closeWorkbench();
      await openWorkbench();
      await waitNode(topicId);
      assert.isOk(nodeEl(rootId));
      // 窗口被其他窗口完全挡住时，浏览器大幅降低尺寸回调频率，React Flow 要很久才画连线（2026-11-05 实测）。
      const edgeDrawn = () => frameDoc().querySelector(".react-flow__edge");
      const hidden = frameWindow().document.visibilityState === "hidden";
      const background = hidden || !frameWindow().document.hasFocus();
      note("p1.reopen.hidden", hidden);
      this.timeout(150000);
      await waitFor(edgeDrawn, { label: "edge", timeout: background ? 120000 : 15000 }).catch(
        async (error) => {
          const w = frameWindow();
          const graph = await app().repository.getGraph(projectId);
          const nodes = Array.from(
            frameDoc().querySelectorAll(".react-flow__node"),
          ) as any[];
          throw new Error(
            `${error.message}; DIAG visibility=${w.document.visibilityState} focus=${w.document.hasFocus()} ` +
              `mainHidden=${win().document.hidden} docShellActive=${win().docShell?.isActive} ` +
              `windowState=${win().windowState} ` +
              `tab=${win().Zotero_Tabs.selectedID} frame=${w.innerWidth}x${w.innerHeight} ` +
              `graphEdges=${graph.edges.length} domNodes=${nodes.length} ` +
              `node0=${nodes[0]?.getAttribute("style")} rect=${nodes[0]?.getBoundingClientRect().width} ` +
              `edgePaths=${frameDoc().querySelectorAll(".react-flow__edges *").length} ` +
              `tabs=${win()
                .Zotero_Tabs._tabs.map((t: any) => t.id + ":" + t.type)
                .join(",")} ` +
              `allEdgesProject=${graph.project.id === projectId}`,
          );
        },
      );
      assert.deepEqual(await app().repository.getLayout(projectId), layoutBefore);
      await waitFor(renderedPosition, { label: "saved position restored on canvas" });
    });
  });

  describe("M6 文献关联与批量定位", function () {
    it("把 Zotero 中选中的两篇文献关联到节点，默认不标为支持", async function () {
      selectLibraryTab();
      await win().ZoteroPane.selectItems([paperA.id, paperB.id]);
      selectWorkbenchTab();
      await openNodeFromDirectory("风险评估证据");
      await contextMenuOn(await waitNode(topicId));
      await menuSelect("add-papers");
      const list = await waitTestId("link-papers-list");
      assert.match(list.textContent, /研究 A/);
      assert.match(list.textContent, /研究 B/);
      assert.strictEqual(byTestId("link-relation").value, "cites");
      await click("link-submit");
      const links: any[] = await waitFor(
        async () => {
          const rows = (await graph()).paperLinks;
          return rows.length === 2 ? rows : null;
        },
        { label: "paper links" },
      );
      for (const link of links) {
        assert.strictEqual(link.relation, "cites");
        assert.strictEqual(link.reviewStatus, "suggested");
        assert.strictEqual(link.nodeId, topicId);
      }
      const { nodes, paperRefs } = await graph();
      assert.lengthOf(
        nodes.filter((n: any) => n.type === "Paper"),
        2,
      );
      assert.include(
        paperRefs.map((r: any) => r.snapshot.title),
        "风险评估研究 A",
      );
      note("p1.derivedEdges.environment", { visibility:frameDoc().visibilityState, hasFocus:frameDoc().hasFocus() });
      await waitFor(() => frameDoc().querySelectorAll(".react-flow__edge").length >= 3, {
        label: "derived edges",
        timeout: frameDoc().hasFocus() ? 15000 : 60000,
      });
    });

    it("重复关联同一批文献不会出错，也不会多出关联", async function () {
      await waitFor(() => !byTestId("link-submit"), { label: "dialog closed" });
      selectLibraryTab();
      await win().ZoteroPane.selectItems([paperA.id]);
      selectWorkbenchTab();
      await openNodeFromDirectory("风险评估证据");
      await contextMenuOn(await waitNode(topicId));
      await menuSelect("add-papers");
      await click("link-submit");
      await waitFor(() => !byTestId("link-submit"), { label: "dialog closed again" });
      assert.lengthOf((await graph()).paperLinks, 2);
    });

    describe("不离开工作台选文献", function () {
      const pickerNow = () =>
        (globalThis as any).Services.wm.getMostRecentWindow("zotero:item-selector");

      async function waitPicker(): Promise<any> {
        return waitFor(() => (pickerNow()?.loaded ? pickerNow() : null), {
          label: "item picker",
        });
      }

      async function waitPickerClosed(): Promise<void> {
        await waitFor(() => !pickerNow(), { label: "item picker closed" });
      }

      async function choose(picker: any, ids: number[]): Promise<void> {
        await picker.collectionsView.selectLibrary(Z().Libraries.userLibraryID);
        await waitFor(
          async () => {
            await picker.itemsView.selectItems(ids);
            return picker.itemsView.getSelectedItems(true).length === ids.length;
          },
          { label: "items chosen in picker" },
        );
        picker.document.querySelector("dialog").acceptDialog();
        await waitPickerClosed();
      }

      it("工具栏按钮不切标签页就能选多篇，重复关联不会多出记录", async function () {
        win().ZoteroPane.itemsView.selection.clearSelection();
        await waitFor(async () => (await app().handlers.selectedPapers()).length === 0, { label: "no preselected papers before picker" });
        selectWorkbenchTab();
        await openNodeFromDirectory("风险评估证据");
        const linksBefore = (await graph()).paperLinks.length;
        await contextMenuOn(await waitNode(topicId));
        await menuSelect("add-papers");
        await choose(await waitPicker(), [paperA.id, paperB.id]);
        assert.strictEqual(win().Zotero_Tabs.selectedID, TAB_ID);
        const list = await waitTestId("link-papers-list");
        assert.match(list.textContent, /研究 A/);
        assert.match(list.textContent, /研究 B/);
        await click("link-submit");
        await waitFor(() => !byTestId("link-submit"), { label: "dialog closed" });
        assert.lengthOf((await graph()).paperLinks, linksBefore);
      });

      it("取消时不打开关联对话框", async function () {
        win().ZoteroPane.itemsView.selection.clearSelection();
        await waitFor(async () => (await app().handlers.selectedPapers()).length === 0, { label: "no preselected papers before cancelling picker" });
        await contextMenuOn(await waitNode(topicId));
        await menuSelect("add-papers");
        (await waitPicker()).document.querySelector("dialog").cancelDialog();
        await waitPickerClosed();
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.isNull(byTestId("link-submit"));
      });

      it("单选用于改绑；窗口已打开时再次调用只把它提到前面", async function () {
        const first = app().handlers.pickPapers({ multiple: false });
        const picker = await waitPicker();
        assert.deepEqual(await app().handlers.pickPapers({ multiple: false }), []);
        assert.strictEqual(pickerNow(), picker);
        await choose(picker, [paperA.id]);
        const picked = await first;
        assert.lengthOf(picked, 1);
        assert.strictEqual(picked[0].itemKey, paperA.key);
      });
    });

    it("批量定位：选中当前库，其他库、回收站、已删除都明确列出", async function () {
      trashedPaper.deleted = true;
      await trashedPaper.saveTx();
      // 走消息桥同一个入口，文献快照也一起保存。
      await app().handlers.applyOps({
        projectId,
        ops: [
          {
            kind: "paperLink.create",
            value: {
              projectId,
              nodeId: topicId,
              library: groupKey,
              itemKey: groupPaper.key,
            },
          },
          {
            kind: "paperLink.create",
            value: {
              projectId,
              nodeId: topicId,
              library: "u",
              itemKey: trashedPaper.key,
            },
          },
          {
            kind: "paperLink.create",
            value: { projectId, nodeId: topicId, library: "u", itemKey: "GONE0000" },
          },
        ],
      });
      await win().ZoteroPane.collectionsView.selectLibrary(Z().Libraries.userLibraryID);
      selectWorkbenchTab();
      await openNodeFromDirectory("风险评估证据");
      // 上面绕过界面写入，要等工作台收到 changed 事件刷新。
      await contextMenuOn(await waitNode(topicId));
      await waitFor(() => /5/.test(byTestId("ctx-locate-all")?.textContent ?? ""), { label: "5 papers listed" });
      await menuSelect("locate-all");
      await waitFor(() => win().Zotero_Tabs.selectedID === "zotero-pane", {
        label: `switched to library, tab=${win().Zotero_Tabs.selectedID} notice=${byTestId("notice")?.textContent}`,
      });
      const report = await waitTestId("locate-report");
      const selected = win().ZoteroPane.getSelectedItems(true);
      note("p1.locate", { selected, report: report.textContent });
      assert.sameMembers(selected, [paperA.id, paperB.id]);
      const text = (id: string) => {
        const element = byTestId(id);
        if (!element) throw new Error(`missing ${id}; report=${report.textContent}`);
        return element.textContent;
      };
      assert.match(text("report-selected"), /研究 A/);
      assert.match(text(`report-other-${groupKey}`), /群组库里的研究/);
      assert.match(text("report-trashed"), /回收站里的研究/);
      assert.match(text("report-missing"), /GONE0000/);
    });

    it("可以继续定位到其他文献库", async function () {
      await click("report-locate-other");
      await waitFor(
        () => win().ZoteroPane.getSelectedItems(true).includes(groupPaper.id),
        { label: "group paper selected" },
      );
      assert.deepEqual(win().ZoteroPane.getSelectedItems(true), [groupPaper.id]);
    });

    it("每篇文献都有去向：报告合计等于关联总数", async function () {
      const papers = (await graph()).paperLinks.map((l: any) => ({
        library: l.library,
        itemKey: l.itemKey,
      }));
      const report = await app().adapter.locatePapers(papers, "u");
      const total =
        report.selected.length +
        report.otherLibrary.length +
        report.trashed.length +
        report.notVisible.length +
        report.missing.length;
      assert.strictEqual(total, papers.length);
    });
  });

  describe("M7 证据卡", function () {
    let evidenceId: string;
    let evidenceNodeId: string;

    /** 触发阅读器自己的标注右键菜单（S4 的做法），菜单由阅读器内部渲染。 */
    async function clickAnnotationMenu(keys: string[]) {
      const internal = reader._internalReader;
      const view = internal._primaryView;
      view._onOpenAnnotationContextMenu(
        Components.utils.cloneInto({ ids: keys, x: 200, y: 200 }, view._iframeWindow),
      );
      const item: any = await waitFor(
        () =>
          Array.from(
            reader._iframeWindow.document.querySelectorAll(
              ".context-menu button",
            ) as any[],
          ).find((button: any) => /证据卡|evidence card/.test(button.textContent)),
        { label: "evidence menu item" },
      );
      item.click();
    }

    before(async function () {
      // 默认为纯文本。这个场景显式开启字段格式，仍通过真实设置界面配置。
      await click("open-settings");
      await click("settings-tab-nodes");
      await click("settings-select-EvidenceRecord");
      await fill("evidence-mode", "fields");
      await waitTestId("evidence-field-population");
      frameDoc().querySelector(".rg-modal-head button").click();
      await waitFor(() => !byTestId("settings-dialog"), { label: "settings closed" });
      reader = await Z().Reader.open(attachment.id, { pageIndex: 0 });
      await reader._initPromise;
      await waitFor(() => reader._internalReader._state.annotations?.length >= 1, {
        label: "annotations loaded",
      });
      // 视图 iframe 准备好之后才能往里克隆参数。
      await waitFor(
        () =>
          reader._internalReader._primaryView?._iframeWindow?.PDFViewerApplication?.pdfViewer?.getPageView(
            0,
          )?.renderingState === 3,
        { timeout: 30000, label: "page rendered" },
      );
    });

    it("从 PDF 标注右键创建证据卡，自动回到工作台并带上原文和页码", async function () {
      await clickAnnotationMenu([annotation.key]);
      const quote = await waitTestId("evidence-quote", 30000);
      assert.strictEqual(win().Zotero_Tabs.selectedID, "researchgraph-workbench-tab");
      assert.match(quote.textContent, /敏感度 0\.82/);
    });

    it("填写内容后创建证据节点并明确关联到研究节点", async function () {
      assert.isOk(byTestId("target-node"));
      assert.equal(byTestId("evidence-relation").value, "");
      await fill("target-node", topicId);
      await fill("evidence-relation", "supports");
      await fill("evidence-name", "风险量表敏感度为 0.82");
      await fill("evidence-description", "直接测量了识别准确性");
      await click("evidence-submit");
      const row: any = await waitFor(async () => (await graph()).evidence[0], {
        label: "evidence saved",
      });
      evidenceId = row.id;
      assert.deepInclude(row, {
        library: "u",
        itemKey: paperA.key,
        annotationKey: annotation.key,
        attachmentKey: attachment.key,
        pageIndex: 1,
        pageLabel: "2",
        quote: "定量结果：敏感度 0.82",
        finding: "",
        extractedBy: "human",
        reviewStatus: "suggested",
      });
      const state = await graph();
      assert.isTrue(state.evidenceLinks.some((link: any) => link.evidenceId === evidenceId && link.nodeId === topicId && link.relation === "supports"));
      const node = state.nodes.find((n: any) => n.evidenceId === evidenceId);
      assert.strictEqual(node.type, "EvidenceRecord");
      assert.equal(node.title, "风险量表敏感度为 0.82");
      assert.equal(node.body, "直接测量了识别准确性");
      evidenceNodeId = node.id;
      await waitNode(evidenceNodeId);
    });

    it("回到节点能看到证据和来源", async function () {
      await waitFor(() => !byTestId("evidence-submit"), { label: "dialog closed" });
      await openNodeFromDirectory("风险评估证据");
      const card = await waitTestId(`evidence-card-${evidenceId}`);
      assert.match(card.textContent, /敏感度 0\.82/);
      assert.match(card.textContent, /风险评估研究 A/);
      await screenshot("p1-node-detail");
    });

    it("关联文献和证据同属来源面板，可按来源类型筛选", async function () {
      const section = await waitTestId("section-linked-nodes");
      assert.isTrue(section.contains(byTestId("sources-board")));
      await fill("source-filter-kind", "paper");
      await waitFor(() => !byTestId(`evidence-card-${evidenceId}`), { label: "papers only" });
      assert.isNotNull(byTestId(`paper-link-${paperA.key}`));
      await fill("source-filter-kind", "evidence");
      await waitTestId(`evidence-card-${evidenceId}`);
      assert.isNull(byTestId(`paper-link-${paperA.key}`));
      await fill("source-filter-kind", "all");
      await waitTestId(`paper-link-${paperA.key}`);
      await screenshot("node-linked-sections");
    });

    it("从证据卡跳回 PDF 标注", async function () {
      closeReaders();
      await waitFor(
        () => !win().Zotero_Tabs._tabs.some((t: any) => t.type === "reader"),
        {
          label: "readers closed",
        },
      );
      const card = await waitTestId(`evidence-card-${evidenceId}`);
      card.dispatchEvent(new (frameWindow().MouseEvent)("dblclick", { bubbles: true }));
      const opened: any = await waitFor(
        () => Z().Reader._readers.find((r: any) => r.itemID === attachment.id),
        { label: "reader opened", timeout: 30000 },
      );
      await opened._initPromise;
      await waitFor(
        () =>
          Array.from(
            opened._internalReader._state.selectedAnnotationIDs ?? ([] as string[]),
          ).includes(annotation.key),
        { label: "annotation selected", timeout: 30000 },
      );
      reader = opened;
    });

    it("证据矩阵已移除，证据数据仍然保留", async function () {
      selectWorkbenchTab();
      assert.isNull(byTestId("toggle-view"));
      assert.isNull(byTestId("evidence-matrix"));
      const state = await graph();
      assert.equal(
        state.evidence.find((e: any) => e.id === evidenceId).population,
        "",
      );
      assert.equal(
        state.evidence.find((e: any) => e.id === evidenceId).resultValue,
        "",
      );
      assert.equal(state.nodes.find((node: any) => node.id === evidenceNodeId).body, "直接测量了识别准确性");
      await waitNode(evidenceNodeId);
    });

    it("从选中文字创建证据：先生成真实高亮，再带 key 进入表单", async function () {
      reader = await Z().Reader.open(attachment.id, { pageIndex: 0 });
      await reader._initPromise;
      const internal = reader._internalReader;
      const view = internal._primaryView;
      await waitFor(
        () =>
          view._iframeWindow.PDFViewerApplication.pdfViewer.getPageView(0)
            ?.renderingState === 3,
        { timeout: 30000, label: "page rendered" },
      );
      const point = (x: number, y: number) => {
        const page = view._iframeWindow.PDFViewerApplication.pdfViewer.getPageView(0);
        const [vx, vy] = page.viewport.convertToViewportPoint(x, y);
        const rect = page.div.getBoundingClientRect();
        return { x: rect.left + vx, y: rect.top + vy };
      };
      const from = point(70, 708);
      const to = point(330, 708);
      const outer = reader._iframe.getBoundingClientRect();
      const inner = view._iframe.getBoundingClientRect();
      const dx = outer.left + inner.left;
      const dy = outer.top + inner.top;
      const utils = (Zotero.getMainWindow() as any).windowUtils;
      const send = (type: string, x: number, y: number, count: number, buttons: number) =>
        utils.sendMouseEvent(
          type,
          x + dx,
          y + dy,
          0,
          count,
          0,
          false,
          0,
          0,
          true,
          false,
          buttons,
        );
      const findButton = () =>
        reader._iframeWindow.document.querySelector(
          '[data-researchgraph-action="create-evidence"]',
        );
      // 页面文字按需加载（见 P0-S4），第一次拖选可能还选不中，重试几次。
      let button: any = null;
      for (let attempt = 0; attempt < 8 && !button; attempt++) {
        send("mousemove", from.x, from.y, 0, 0);
        send("mousedown", from.x, from.y, 1, 1);
        await Z().Promise.delay(100);
        send("mousemove", (from.x + to.x) / 2, to.y, 0, 1);
        await Z().Promise.delay(200);
        send("mousemove", to.x, to.y, 0, 1);
        await Z().Promise.delay(200);
        send("mouseup", to.x, to.y, 1, 0);
        button = await waitFor(findButton, { label: "popup", timeout: 3000 }).catch(
          () => null,
        );
      }
      assert.isOk(
        button,
        `选中文字后应出现按钮; tab=${win().Zotero_Tabs.selectedID} readerTab=${reader.tabID} from=${JSON.stringify(from)} to=${JSON.stringify(to)} offset=${dx},${dy} win=${win().innerWidth}x${win().innerHeight} tool=${JSON.stringify(internal._state.tool?.type)} selection=${JSON.stringify(view._selectionRanges?.length)} chars=${view._pdfPages?.[0]?.chars?.length} popup=${JSON.stringify(internal._state.primaryViewSelectionPopup?.annotation?.text ?? null)}`,
      );
      const selectedText = String(
        internal._state.primaryViewSelectionPopup?.annotation?.text ?? "",
      ).trim();
      assert.isNotEmpty(selectedText);
      assert.include("Page 1 sample result", selectedText);
      const before = attachment.getAnnotations().length;
      button.click();
      const quote = await waitTestId("evidence-quote", 30000);
      assert.equal(quote.textContent.trim(), selectedText);
      await waitFor(() => attachment.getAnnotations().length === before + 1, {
        label: "highlight created",
      });
      await fill("target-project", projectId);
      await fill("evidence-name", "选区证据");
      // 合成 input 事件之后让 React 完成一次渲染，再触发提交。
      await Z().Promise.delay(50);
      await waitFor(() => !byTestId("evidence-submit")?.disabled, { label: "selection target ready" });
      const selectedProject = byTestId("target-project")?.value;
      await click("evidence-submit");
      const row: any = await waitFor(
        async () => (await app().repository.getGraph(selectedProject)).evidence.find((e: any) => e.quote.trim() === selectedText),
        { label: `selection evidence project=${selectedProject}` },
      );
      assert.isString(row.annotationKey);
      const created = await Z().Items.getByLibraryAndKeyAsync(
        attachment.libraryID,
        row.annotationKey,
      );
      assert.isTrue(created.isAnnotation());
      assert.equal(created.annotationText.trim(), selectedText);
      assert.equal(row.quote.trim(), selectedText);
      assert.strictEqual(row.pageIndex, 0);
    });
  });

  describe("M8 从文献反向进入", function () {
    /** 侧栏内容可能在 shadow DOM 里，普通选择器穿不进去。 */
    const deepFind = (root: any, selector: string): any => {
      const direct = root.querySelector(selector);
      if (direct) return direct;
      for (const element of root.querySelectorAll("*")) {
        if (element.shadowRoot) {
          const found = deepFind(element.shadowRoot, selector);
          if (found) return found;
        }
      }
      return null;
    };
    const sectionBody = () =>
      deepFind(win().document, `[data-researchgraph-usage="${paperA.key}"]`);

    it("文献侧栏显示关联的节点和证据卡", async function () {
      closeReaders();
      selectLibraryTab();
      await win().ZoteroPane.selectItems([paperA.id]);
      const body = await waitFor(sectionBody, {
        timeout: 20000,
        label: "usage section",
      }).catch((error) => {
        const panes = Array.from(
          win().document.querySelectorAll("item-pane-custom-section") as any[],
        ).map((pane: any) => pane.outerHTML.slice(0, 900));
        throw new Error(
          `${error.message}; selected=${win().ZoteroPane.getSelectedItems(true)}; ${panes.join(" | ")}`,
        );
      });
      await waitFor(() => /风险评估证据/.test(sectionBody().textContent), {
        label: "usage text",
      });
      assert.match(body.textContent, new RegExp(PROJECT_TITLE));
      assert.match(body.textContent, /敏感度 0\.82/);
    });

    it("从侧栏点击节点，工作台打开并选中该节点", async function () {
      const button = sectionBody().querySelector(
        `[data-researchgraph-node="${topicId}"]`,
      );
      button.click();
      await waitFor(
        () => win().Zotero_Tabs.selectedID === "researchgraph-workbench-tab",
        {
          label: "workbench selected",
        },
      );
      await waitFor(() => byTestId("node-title")?.value === "风险评估证据", {
        label: "node selected",
      });
    });

    it("右键菜单“关联到 ResearchGraph”打开关联对话框", async function () {
      selectLibraryTab();
      await win().ZoteroPane.selectItems([groupPaper.id]);
      await win().ZoteroPane.selectItems([paperB.id]);
      const popup = win().document.getElementById("zotero-itemmenu");
      await win().ZoteroPane.buildItemContextMenu();
      const shown = new Promise((resolve) =>
        popup.addEventListener("popupshown", resolve, { once: true }),
      );
      popup.openPopupAtScreen(200, 200, true);
      await shown;
      const item: any = await waitFor(
        () =>
          Array.from(popup.querySelectorAll("menuitem") as any[]).find((entry: any) => /ResearchGraph/.test(entry.getAttribute("label") || "")),
        { label: "menu entry" },
      );
      item.doCommand();
      if (popup.state !== "closed") popup.hidePopup();
      const list = await waitTestId("link-papers-list", 20000);
      assert.match(list.textContent, /研究 B/);
      assert.strictEqual(win().Zotero_Tabs.selectedID, "researchgraph-workbench-tab");
      const backdrop = frameDoc().querySelector(".rg-modal-head button");
      backdrop.click();
      await waitFor(() => !byTestId("link-submit"), { label: "dialog closed" });
    });
  });

  describe("M9 来源失效", function () {
    let merged: any;
    let master: any;
    let fragile: any;
    let fragileAttachment: any;
    let fragileAnnotation: any;

    const check = async (locator: any) => app().adapter.checkSource(locator);
    const u = (item: any) => ({ library: "u", itemKey: item.key });

    before(async function () {
      fragile = await createPaper("即将被删除标注的文献");
      fragileAttachment = await pdf("p1-fragile", fragile, 3);
      fragileAnnotation = await addAnnotation(fragileAttachment, 2, "会被删除的标注");
    });

    it("正常来源是 ok", async function () {
      assert.strictEqual(
        (await check({ paper: u(paperA), annotationKey: annotation.key })).status,
        "ok",
      );
    });

    it("标注被永久删除：显示来源失效，按页码降级打开并提示", async function () {
      const [evidenceId] = (
        await app().mutation.apply(
          [
            {
              kind: "evidence.create",
              value: {
                library: "u",
                itemKey: fragile.key,
                annotationKey: fragileAnnotation.key,
                attachmentKey: fragileAttachment.key,
                pageIndex: 2,
                pageLabel: "3",
                quote: "会被删除的标注",
                finding: "脆弱证据",
              },
            },
          ],
          { projectId },
        )
      ).ids;
      await app().mutation.apply(
        [
          {
            kind: "evidenceLink.create",
            value: { projectId, evidenceId, nodeId: rootId, relation: "qualifies" },
          },
        ],
        { projectId },
      );
      await fragileAnnotation.eraseTx();

      selectWorkbenchTab();
      await openNodeFromDirectory((await graph()).nodes.find((n: any) => n.id === rootId).title);
      await waitFor(
        () =>
          byTestId(`evidence-card-${evidenceId}`)?.querySelector(
            '[data-testid="source-broken"]',
          ),
        { label: "broken badge", timeout: 20000 },
      );
      assert.isOk(byTestId("broken-banner"));
      await screenshot("p1-broken");

      const result = await app().adapter.openSource({
        paper: u(fragile),
        annotationKey: "ERASEDKEY",
        attachmentKey: fragileAttachment.key,
        pageIndex: 2,
      });
      assert.deepEqual(result, { status: "opened", via: "page", degraded: "annotation" });
      closeReaders();

      const noPage = await app().adapter.openSource({
        paper: u(fragile),
        annotationKey: "ERASEDKEY",
      });
      assert.deepEqual(noPage, { status: "broken", reason: "annotation" });
    });

    it("修复：不再使用标注后恢复正常，且可撤销", async function () {
      selectWorkbenchTab();
      const evidence = (await graph()).evidence.find((row: any) => row.finding === "脆弱证据");
      await contextMenuOn(await waitTestId("evidence-card-" + evidence.id));
      await menuSelect("repair-drop-annotation");
      await waitFor(
        async () => {
          const row = (await graph()).evidence.find((e: any) => e.finding === "脆弱证据");
          return row.annotationKey === null;
        },
        { label: "annotation dropped" },
      );
      await waitFor(
        async () => {
          const report = await app().handlers.checkSources({ projectId });
          const row = (await graph()).evidence.find((e: any) => e.finding === "脆弱证据");
          return report.evidence[row.id].status === "ok";
        },
        { label: "source ok" },
      );
    });

    it("文献进回收站后，附件和标注也判为失效（沿父条目向上查）", async function () {
      const paper = await createPaper("被放进回收站");
      const att = await pdf("p1-trash", paper, 1);
      const anno = await addAnnotation(att, 0, "x");
      paper.deleted = true;
      await paper.saveTx();
      assert.strictEqual((await check({ paper: u(paper) })).status, "trashed");
      assert.strictEqual(
        (await check({ paper: u(paper), annotationKey: anno.key })).status,
        "trashed",
      );
      assert.strictEqual(
        (
          await app().adapter.openSource({
            paper: { library: "u", itemKey: "NOSUCHKEY" },
          })
        ).status,
        "broken",
      );
    });

    it("文件被删除没有事件，全量校验能发现", async function () {
      const paper = await createPaper("文件会丢");
      const att = await pdf("p1-missing", paper, 1);
      await IOUtils().remove(await att.getFilePathAsync());
      const health = await check({ paper: u(paper), attachmentKey: att.key });
      assert.strictEqual(health.status, "file-missing");
      assert.deepEqual(
        await app().adapter.openSource({ paper: u(paper), attachmentKey: att.key }),
        { status: "broken", reason: "attachment" },
      );
    });

    it("永久删除文献：判为 erased，定位归入 missing", async function () {
      const paper = await createPaper("将被永久删除");
      const key = paper.key;
      await paper.eraseTx();
      assert.strictEqual(
        (await check({ paper: { library: "u", itemKey: key } })).status,
        "erased",
      );
    });

    it("合并：只建议改绑，用户确认后才改；标注 key 依然有效", async function () {
      master = await createPaper("接管的文献");
      merged = await createPaper("被合并的文献");
      const masterAtt = await pdf("p1-master", master, 2);
      const mergedAtt = await pdf("p1-master", merged, 2);
      const anno = await addAnnotation(mergedAtt, 0, "合并前的标注");
      void masterAtt;
      const { ids } = await app().mutation.apply(
        [
          {
            kind: "evidence.create",
            value: {
              library: "u",
              itemKey: merged.key,
              annotationKey: anno.key,
              attachmentKey: mergedAtt.key,
              pageIndex: 0,
              finding: "合并证据",
              quote: "合并前的标注",
            },
          },
        ],
        { projectId },
      );
      const evidenceId = ids[0];
      await app().mutation.apply(
        [
          {
            kind: "evidenceLink.create",
            value: { projectId, evidenceId, nodeId: rootId, relation: "informs" },
          },
          {
            kind: "paperLink.create",
            value: { projectId, nodeId: rootId, library: "u", itemKey: merged.key },
          },
        ],
        { projectId },
      );
      const { mergeItems } = ChromeUtils.importESModule(
        "chrome://zotero/content/mergeItems.mjs",
      ) as any;
      await mergeItems(master, [merged]);

      const health = await check({ paper: u(merged), annotationKey: anno.key });
      assert.strictEqual(health.status, "merged");
      assert.deepEqual(health.replacedBy, u(master));
      // 没有确认之前数据不变。
      const row = (await graph()).evidence.find((e: any) => e.id === evidenceId);
      assert.strictEqual(row.itemKey, merged.key);

      selectWorkbenchTab();
      await closeWorkbench();
      await openWorkbench();
      await openNodeFromDirectory((await graph()).nodes.find((n: any) => n.id === rootId).title);
      const card = await waitTestId(`evidence-card-${evidenceId}`);
      await waitFor(() => card.querySelector('[data-testid="source-broken"]'), {
        label: "merged source badge",
        timeout: 20000,
      });
      await contextMenuOn(card);
      const suggestion = await waitTestId("ctx-repair-merged");
      assert.match(suggestion.textContent, /接管的文献/);
      await menuSelect("repair-merged");
      await waitFor(
        async () =>
          (await graph()).evidence.find((e: any) => e.id === evidenceId).itemKey ===
          master.key,
        { label: "rebound" },
      );
      const after = (await graph()).evidence.find((e: any) => e.id === evidenceId);
      assert.strictEqual(after.annotationKey, anno.key);
      assert.isNull(after.attachmentKey);
      assert.include(
        (await graph()).paperLinks.map((l: any) => l.itemKey),
        master.key,
      );
      assert.strictEqual(
        (await check({ paper: u(master), annotationKey: anno.key })).status,
        "ok",
      );
    });
  });

  describe("M3 备份与恢复", function () {
    it("导出的数据能写入文件、读回并通过校验，导入成副本", async function () {
      const data = await app().backup.exportProject(projectId);
      const path = PathUtils.join(Z().getTempDirectory().path, "p1-export.json");
      await Z().File.putContentsAsync(path, JSON.stringify(data));
      const back = JSON.parse(await Z().File.getContentsAsync(path));
      const result = await app().backup.importProject(back);
      assert.isTrue(result.copied);
      const copy = await app().repository.getGraph(result.projectId);
      assert.lengthOf(copy.nodes, data.nodes.length);
      assert.lengthOf(copy.evidenceLinks, data.evidenceLinks.length);
      await app().mutation.undo(result.projectId);
      assert.isNull(await app().repository.getGraph(result.projectId));
    });

    it("文件选择器模块可用", function () {
      const { FilePicker } = (win() as any).ChromeUtils.importESModule(
        "chrome://zotero/content/modules/filePicker.mjs",
      );
      const fp = new FilePicker();
      assert.isFunction(fp.init);
      assert.isFunction(fp.show);
    });
  });

  describe("连接与错误提示", function () {
    it("非法操作显示在界面上，不写入数据", async function () {
      selectWorkbenchTab();
      // 项目名改到左侧右键菜单后，空名称在输入框里就被当作放弃；这里改用节点标题触发写入入口的校验。
      const before = (await graph()).nodes.find((n: any) => n.id === topicId).title;
      await contextMenuOn(await waitNode(topicId));
      await menuSelect("edit");
      await waitTestId("node-title");
      await fillAndCommit("node-title", "");
      const notice = await waitTestId("notice");
      assert.match(notice.textContent, /标题|Title/);
      assert.strictEqual(
        (await graph()).nodes.find((n: any) => n.id === topicId).title,
        before,
      );
    });

    it("历史面板记录了操作", async function () {
      await click("tab-history");
      await waitFor(
        () => frameDoc().querySelectorAll('[data-testid="history-entry"]').length > 3,
        {
          label: "history",
        },
      );
      await click("tab-detail");
    });

    it("删除节点只影响图谱，不碰 Zotero 文献", async function () {
      const paperNode = (await graph()).nodes.find(
        (n: any) => n.type === "Paper" && n.paperItemKey === paperB.key,
      );
      await openNodeFromDirectory(paperNode.title);
      await contextMenuOn(await waitNode(paperNode.id));
      await menuSelect("delete");
      await waitFor(
        async () => !(await graph()).nodes.some((n: any) => n.id === paperNode.id),
        { label: "node deleted" },
      );
      assert.isFalse((await Z().Items.getAsync(paperB.id)).deleted);
      await click("undo");
      await waitFor(async () => (await graph()).nodes.some((node: any) => node.id === paperNode.id), { label: "paper node restored in database" });
      await waitNode(paperNode.id);
      await screenshot("p1-final");
    });
  });

  describe("数据库重开（插件停用再启用）", function () {
    it("数据都还在，工作台能正常恢复", async function () {
      const before = await graph();
      const layoutBefore = await app().repository.getLayout(projectId);
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      ) as any;
      const plugin = await AddonManager.getAddonByID(config.addonID);
      await plugin.disable();
      await waitFor(() => !Z().ResearchGraph, { label: "plugin off" });
      await plugin.enable();
      await waitFor(() => Z().ResearchGraph?.data.initialized, {
        timeout: 30000,
        label: "plugin on",
      }).catch(async (error) => {
        const errors = ((await Z().getErrors(true)) as string[]).slice(-12).join(" || ");
        throw new Error(
          `${error.message}; exists=${!!Z().ResearchGraph} startupError=${Z().ResearchGraph?.data.startupError} active=${plugin.isActive} errors=${errors}`,
        );
      });
      assert.deepEqual(await app().repository.getGraph(projectId), before);
      assert.deepEqual(await app().repository.getLayout(projectId), layoutBefore);
      assert.isNull(addon().data.startupError);
      await openWorkbench();
      await waitFor(
        () =>
          frameDoc().querySelectorAll(".react-flow__node").length === before.nodes.length,
        { label: "all nodes rendered" },
      );
    });
  });
});
