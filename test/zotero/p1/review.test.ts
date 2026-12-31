import { assert } from "chai";
import {
  Z,
  createGroup,
  createPaper,
  flushNotes,
  minimalPdf,
  waitFor,
  win,
} from "../_helpers";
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
  openWorkbench,
  openNodeFromDirectory,
  selectLibraryTab,
  selectWorkbenchTab,
  waitTestId,
} from "./_ui";

/** 复核 P1 时发现的问题，以及 P0 报告里留给 M7–M9 的未验证项。 */
describe("P1 复核", function () {
  this.timeout(120000);

  const IOUtils = () => (globalThis as any).IOUtils;
  const u = (item: any) => ({ library: "u", itemKey: item.key });
  const pdf = async (name: string, parent: any, pages: number) => {
    const path = PathUtils.join(Z().getTempDirectory().path, `${name}.pdf`);
    await IOUtils().write(path, minimalPdf(pages));
    return Z().Attachments.importFromFile({ file: path, parentItemID: parent.id });
  };
  const annotate = async (
    att: any,
    position: unknown,
    text: string,
    sortIndex = "00000|000000|00000",
  ) => {
    const item = new (Z().Item)("annotation");
    item.libraryID = att.libraryID;
    item.parentID = att.id;
    item.annotationType = "highlight";
    item.annotationColor = "#ffd400";
    item.annotationText = text;
    item.annotationComment = "";
    item.annotationPageLabel = "1";
    item.annotationSortIndex = sortIndex;
    item.annotationPosition = JSON.stringify(position);
    await item.saveTx();
    return item;
  };
  const pagePosition = { pageIndex: 0, rects: [[72, 700, 300, 724]] };
  const closeReaders = () => {
    for (const tab of [...win().Zotero_Tabs._tabs]) {
      if (tab.type === "reader") win().Zotero_Tabs.close(tab.id);
    }
  };
  const newProject = async (title: string) => {
    const section = await waitTestId("projects-section");
    await contextMenuOn(section.querySelector("h2"));
    await menuSelect("project-new");
    await fillAndCommit("project-rename", title);
    const row: any = await waitFor(
      async () =>
        (await app().repository.listProjects()).find((p: any) => p.title === title),
      { label: `project ${title}` },
    );
    await waitFor(() => byTestId("project-title")?.textContent === title, {
      label: "project shown",
    });
    return row.id as string;
  };

  const SETTINGS_PREF = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  before(async function () {
    // 这里的用例假定新项目自带根节点，打开默认关闭的“根节点与层级”插件。
    originalSettings = Z().Prefs.get(SETTINGS_PREF, true);
    const current = JSON.parse(typeof originalSettings === "string" ? originalSettings : "{}");
    Z().Prefs.set(SETTINGS_PREF, JSON.stringify({ ...current, enabledFeatures: ["structure", "root"] }), true);
    await closeWorkbench();
    await openWorkbench();
    selectWorkbenchTab();
  });

  after(async function () {
    if (typeof originalSettings === "string") Z().Prefs.set(SETTINGS_PREF, originalSettings, true);
    else Z().Prefs.clear(SETTINGS_PREF, true);
    closeReaders();
    await flushNotes();
  });

  describe("界面", function () {
    it("撤销到项目创建之前不会卡在“正在加载”，还能重做", async function () {
      const id = await newProject("将被撤销的项目");
      await click("undo");
      await waitFor(async () => (await app().repository.getGraph(id))?.project.title !== "将被撤销的项目", { label: "rename undone" });
      await click("undo");
      const notice = await waitTestId("notice-redo");
      await waitFor(
        () =>
          !/正在加载|Loading/.test(frameDoc().querySelector(".rg-center").textContent),
        {
          label: "not loading",
        },
      );
      assert.isNull(await app().repository.getGraph(id));
      await click("notice-redo");
      await waitFor(async () => !!(await app().repository.getGraph(id)), { label: "creation redone" });
      await click("redo");
      await waitFor(() => byTestId("project-title")?.textContent === "将被撤销的项目", {
        label: "project restored",
      });
      assert.isOk(await app().repository.getGraph(id));
    });

    it("定位期间取消选中，返回的定位报告仍能显示", async function () {
      const paper = await createPaper("证据面板定位");
      const projectId = await newProject("定位报告项目");
      const key = paper.key;
      const { ids } = await app().mutation.apply(
        [
          {
            kind: "evidence.create",
            value: { library: "u", itemKey: key, quote: "原文", finding: "发现" },
          },
        ],
        { projectId },
      );
      const graph = await app().repository.getGraph(projectId);
      const rootId = graph.nodes[0].id;
      await app().mutation.apply(
        [
          {
            kind: "evidenceLink.create",
            value: { projectId, evidenceId: ids[0], nodeId: rootId, relation: "informs" },
          },
        ],
        { projectId },
      );
      await paper.eraseTx();

      // 证据页已由节点目录取代，从关联节点的详情操作真实证据卡。
      await openNodeFromDirectory(graph.nodes.find((n: any) => n.id === rootId).title);
      await waitTestId(`directory-node-${rootId}`);
      // 延迟真实适配器的返回，确定取消选择发生在结果到达前，验证空选择分支。
      const adapter = app().adapter;
      const original = adapter.locatePapers;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = false;
      adapter.locatePapers = async (...args: any[]) => {
        started = true;
        await gate;
        return original.apply(adapter, args);
      };
      try {
        Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: rootId });
        await waitTestId("node-panel");
        await contextMenuOn(frameDoc().querySelector(`.react-flow__node[data-id="${rootId}"]`));
        await menuSelect("locate-all");
        await waitFor(() => started, { label: "locate started" });
        const pane = frameDoc().querySelector(".react-flow__pane");
        const view = frameWindow();
        const rect = pane.getBoundingClientRect();
        const position = {
          bubbles: true, cancelable: true, pointerId: 1, isPrimary: true,
          pointerType: "mouse", button: 0, clientX: rect.left + 4, clientY: rect.top + 4,
        };
        // Synthetic pointer events do not register a native pointer to capture.
        pane.setPointerCapture = () => {};
        pane.releasePointerCapture = () => {};
        try {
          pane.dispatchEvent(new view.PointerEvent("pointerdown", { ...position, buttons: 1 }));
          pane.dispatchEvent(new view.PointerEvent("pointerup", { ...position, buttons: 0 }));
        } finally {
          delete pane.setPointerCapture;
          delete pane.releasePointerCapture;
        }
        await waitFor(() => !byTestId("node-panel"), {
          label: "deselected before result",
        });
      } finally {
        adapter.locatePapers = original;
        release();
      }
      const report = await waitTestId("report-missing", 20000);
      assert.match(report.textContent, new RegExp(key));
    });
  });

  describe("来源修复", function () {
    it("保存的附件被删除后可以修复，不会卡住", async function () {
      const paper = await createPaper("附件被替换");
      const oldAtt = await pdf("review-old", paper, 1);
      const projectId = await newProject("附件修复项目");
      const graph = await app().repository.getGraph(projectId);
      const { ids } = await app().mutation.apply(
        [
          {
            kind: "evidence.create",
            value: {
              library: "u",
              itemKey: paper.key,
              attachmentKey: oldAtt.key,
              pageIndex: 0,
              quote: "原文",
            },
          },
        ],
        { projectId },
      );
      await app().mutation.apply(
        [
          {
            kind: "evidenceLink.create",
            value: {
              projectId,
              evidenceId: ids[0],
              nodeId: graph.nodes[0].id,
              relation: "informs",
            },
          },
        ],
        { projectId },
      );
      await oldAtt.eraseTx();
      await pdf("review-new", paper, 2);

      selectWorkbenchTab();
      await openNodeFromDirectory(graph.nodes[0].title);
      const card = await waitFor(
        () => {
          const candidate = byTestId("sources-board")?.querySelector(`[data-testid="evidence-card-${ids[0]}"]`);
          return candidate?.querySelector('[data-testid="source-broken"]') ? candidate : null;
        },
        { timeout: 20000, label: "card with missing attachment" },
      );
      frameDoc().getSelection()?.removeAllRanges();
      await contextMenuOn(card);
      await menuSelect("repair-drop-attachment");
      await waitFor(
        async () => (await app().store.get("evidence", ids[0])).attachmentKey === null,
        { label: "attachment dropped" },
      );
      const health = await app().adapter.checkSource({
        paper: u(paper),
        attachmentKey: null,
      });
      assert.strictEqual(health.status, "ok");
    });

    const merge = async (master: any, other: any) => {
      const { mergeItems } = ChromeUtils.importESModule(
        "chrome://zotero/content/mergeItems.mjs",
      ) as any;
      await mergeItems(master, [other]);
    };

    it("合并后回收站被清空：标注还在，仍建议改绑，且能打开", async function () {
      const master = await createPaper("接管文献（清空回收站）");
      const other = await createPaper("被合并后清空");
      await pdf("review-erase-master", master, 2);
      const att = await pdf("review-erase-other", other, 2);
      const annotation = await annotate(att, pagePosition, "合并后的标注");
      const otherKey = other.key;
      await merge(master, [other][0]);
      assert.isTrue(other.deleted);
      await other.eraseTx();

      const locator = {
        paper: { library: "u", itemKey: otherKey },
        annotationKey: annotation.key,
      };
      const health = await app().adapter.checkSource(locator);
      assert.strictEqual(health.status, "merged");
      assert.deepEqual(health.replacedBy, u(master));
      const opened = await app().adapter.openSource(locator);
      assert.deepEqual(opened, { status: "opened", via: "annotation" });
      closeReaders();
    });

    it("PDF 内容不同时合并：标注随附件移到接管文献，key 不变", async function () {
      const master = await createPaper("接管文献（不同 PDF）");
      const other = await createPaper("被合并（不同 PDF）");
      await pdf("review-diff-master", master, 1);
      const att = await pdf("review-diff-other", other, 4);
      const annotation = await annotate(att, pagePosition, "不同 PDF 的标注");
      await merge(master, other);

      const health = await app().adapter.checkSource({
        paper: u(other),
        annotationKey: annotation.key,
      });
      assert.strictEqual(health.status, "merged");
      assert.deepEqual(health.replacedBy, u(master));
      const after = await Z().Items.getByLibraryAndKeyAsync(
        master.libraryID,
        annotation.key,
      );
      assert.isOk(after, "标注 key 应继续有效");
      assert.strictEqual(
        after.topLevelItem?.id ?? after.parentItem.parentItem.id,
        master.id,
      );
      const check = await app().adapter.checkSource({
        paper: u(master),
        annotationKey: annotation.key,
      });
      assert.strictEqual(check.status, "ok");
    });
  });

  describe("文件还没下载（模拟同步库，没有连接真实服务器）", function () {
    const Local = () => Z().Sync.Storage.Local;
    const Runner = () => Z().Sync.Runner;
    let original: { enabled: any; download: any };
    let paper: any;
    let att: any;
    let path: string;
    let downloads = 0;
    let downloadWorks = true;

    before(async function () {
      paper = await createPaper("未下载的文献");
      att = await pdf("review-remote", paper, 1);
      path = await att.getFilePathAsync();
      const bytes = await IOUtils().read(path);
      att.attachmentSyncedHash = "0123456789abcdef0123456789abcdef";
      await att.saveTx({ skipAll: true });
      await IOUtils().remove(path);
      original = {
        enabled: Local().getEnabledForLibrary,
        download: Runner().downloadFile,
      };
      Local().getEnabledForLibrary = () => true;
      Runner().downloadFile = async () => {
        downloads++;
        if (!downloadWorks) throw new Error("模拟下载失败");
        await IOUtils().write(path, bytes);
        return { localChanges: true };
      };
    });

    after(function () {
      Local().getEnabledForLibrary = original.enabled;
      Runner().downloadFile = original.download;
    });

    it("校验不算文件缺失；下载失败时打开明确报错", async function () {
      const health = await app().adapter.checkSource({
        paper: u(paper),
        attachmentKey: att.key,
      });
      assert.strictEqual(health.status, "ok");
      downloadWorks = false;
      const result = await app().adapter.openSource({
        paper: u(paper),
        attachmentKey: att.key,
      });
      assert.deepEqual(result, { status: "broken", reason: "attachment" });
      downloadWorks = true;
    });

    it("打开时先下载再进阅读器", async function () {
      const before = downloads;
      const result = await app().adapter.openSource({
        paper: u(paper),
        attachmentKey: att.key,
      });
      assert.strictEqual(result.status, "opened");
      assert.strictEqual(downloads, before + 1);
      closeReaders();
    });
  });

  describe("P0 留下的未验证项", function () {
    it("只读群组库：不能新建高亮，已有标注仍能生成证据草稿", async function () {
      const group = await createGroup("只读群组库");
      const paper = await createPaper("只读库文献", group.libraryID);
      const att = await pdf("review-readonly", paper, 1);
      const annotation = await annotate(att, pagePosition, "只读库的标注");
      assert.isTrue(app().adapter.isEditable(att.id));
      const library = Z().Libraries.get(group.libraryID);
      library.editable = false;
      await library.saveTx();
      try {
        assert.isFalse(app().adapter.isEditable(att.id));
        const draft = await app().adapter.draftFromAnnotation(
          group.libraryID,
          annotation.key,
        );
        assert.strictEqual(draft.quote, "只读库的标注");
        assert.strictEqual(draft.paper.library, `g:${group.id}`);
      } finally {
        library.editable = true;
        await library.saveTx();
      }
    });

    it("网页快照的标注没有页码：草稿 pageIndex 为空，仍能按标注打开", async function () {
      const paper = await createPaper("网页快照文献");
      const file = PathUtils.join(Z().getTempDirectory().path, "review-snapshot.html");
      await IOUtils().writeUTF8(
        file,
        "<!doctype html><html><body><p>Snapshot text</p></body></html>",
      );
      const att = await Z().Attachments.importFromFile({ file, parentItemID: paper.id });
      assert.strictEqual(att.attachmentReaderType, "snapshot");
      const annotation = await annotate(
        att,
        { type: "CssSelector", value: "p" },
        "Snapshot text",
        "00000010",
      );
      const draft = await app().adapter.draftFromAnnotation(
        att.libraryID,
        annotation.key,
      );
      assert.isNull(draft.pageIndex);
      assert.strictEqual(draft.annotationKey, annotation.key);
      const result = await app().adapter.openSource({
        paper: u(paper),
        annotationKey: annotation.key,
        pageIndex: null,
      });
      assert.deepEqual(result, { status: "opened", via: "annotation" });
      closeReaders();
    });

    it("阅读器标签页右侧的文献侧栏也显示分区", async function () {
      const paper = await createPaper("阅读器侧栏文献");
      const att = await pdf("review-reader-pane", paper, 1);
      const reader = await Z().Reader.open(att.id);
      await reader._initPromise;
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
      const context = win().ZoteroContextPane;
      if (context?.collapsed !== undefined) context.collapsed = false;
      const body = await waitFor(
        () => deepFind(win().document, `[data-researchgraph-usage="${paper.key}"]`),
        { timeout: 20000, label: "section in reader tab" },
      );
      assert.isOk(body);
      closeReaders();
      selectLibraryTab();
    });
  });
});
