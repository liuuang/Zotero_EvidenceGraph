import { assert } from "chai";
import { Z, createPaper, flushNotes, minimalPdf, note, waitFor } from "./_helpers";

/**
 * P0-S4：阅读器入口。验证选中文字弹窗和标注右键菜单能否拿到原文、页码和标注 key。
 * 选区由窗口级合成鼠标事件产生，走的是阅读器自己的选区逻辑，但不等于真人操作。
 */
describe("P0-S4 阅读器入口", function () {
  this.timeout(90000);

  const MENU_LABEL = "RG 探针：加入证据";
  const POPUP_BUTTON = "rg-probe-popup-button";

  let attachment: any;
  let annotation: any;
  let second: any;
  let reader: any;

  const selectionEvents: any[] = [];
  const handlerErrors: string[] = [];
  const popupClicks: string[] = [];
  const menuCommands: string[][] = [];
  let contextMenuEvents = 0;

  const onSelectionPopup = (event: any) => {
    try {
      const a = event.params.annotation;
      selectionEvents.push({
        type: a?.type,
        id: a?.id,
        text: a?.text,
        pageLabel: a?.pageLabel,
        sortIndex: a?.sortIndex,
        pageIndex: a?.position?.pageIndex,
        rects: a?.position?.rects
          ? JSON.parse(JSON.stringify(a.position.rects))
          : undefined,
      });
      const text = a?.text;
      const button = event.doc.createElement("button");
      button.id = POPUP_BUTTON;
      button.textContent = "加入证据";
      button.addEventListener("click", () => popupClicks.push(text));
      event.append(button);
    } catch (e) {
      handlerErrors.push(String(e));
    }
  };

  const onAnnotationMenu = (event: any) => {
    try {
      contextMenuEvents++;
      const ids = Array.from(event.params.ids as string[]);
      event.append({
        label: MENU_LABEL,
        onCommand: () => menuCommands.push(ids),
      });
    } catch (e) {
      handlerErrors.push(String(e));
    }
  };

  async function createAnnotation(pageIndex: number, text: string) {
    const item = new (Z().Item)("annotation");
    item.libraryID = attachment.libraryID;
    item.parentID = attachment.id;
    item.annotationType = "highlight";
    item.annotationColor = "#ffd400";
    item.annotationText = text;
    item.annotationComment = "";
    item.annotationPageLabel = String(pageIndex + 1);
    item.annotationSortIndex = `${String(pageIndex).padStart(5, "0")}|000000|00000`;
    item.annotationPosition = JSON.stringify({ pageIndex, rects: [[72, 700, 300, 724]] });
    await item.saveTx();
    return item;
  }

  const internal = () => reader._internalReader;
  const view = () => internal()._primaryView;

  /** 把 PDF 坐标换算成阅读器内层 iframe 的视口坐标。 */
  function clientPoint(pageIndex: number, x: number, y: number) {
    const pdfWindow = view()._iframeWindow;
    const pageView = pdfWindow.PDFViewerApplication.pdfViewer.getPageView(pageIndex);
    const [vx, vy] = pageView.viewport.convertToViewportPoint(x, y);
    const rect = pageView.div.getBoundingClientRect();
    return { x: rect.left + vx, y: rect.top + vy };
  }

  /** 用窗口级鼠标事件拖过一段文字，由 Zotero 自己生成 pointer 和 mouse 事件。 */
  async function dragSelect(pageIndex: number): Promise<void> {
    const from = clientPoint(pageIndex, 70, 708);
    const to = clientPoint(pageIndex, 330, 708);

    // windowUtils 只在主窗口可用，坐标要加上两层 iframe 的偏移。
    const outer = reader._iframe.getBoundingClientRect();
    const inner = view()._iframe.getBoundingClientRect();
    const dx = outer.left + inner.left;
    const dy = outer.top + inner.top;
    const utils = (Zotero.getMainWindow() as any).windowUtils;
    // 拖动时必须声明左键按下（最后一个参数 buttons），否则阅读器会忽略移动。
    const send = (type: string, x: number, y: number, clickCount: number, buttons: number) =>
      utils.sendMouseEvent(
        type,
        x + dx,
        y + dy,
        0,
        clickCount,
        0,
        false,
        0,
        0,
        true,
        false,
        buttons,
      );
    send("mousemove", from.x, from.y, 0, 0);
    send("mousedown", from.x, from.y, 1, 1);
    await Z().Promise.delay(100);
    // 移动处理带节流，每次移动之后要等一下。
    send("mousemove", (from.x + to.x) / 2, to.y, 0, 1);
    await Z().Promise.delay(200);
    send("mousemove", to.x, to.y, 0, 1);
    await Z().Promise.delay(200);
    send("mouseup", to.x, to.y, 1, 0);
    await Z().Promise.delay(300);
  }

  /** 触发阅读器自己的标注右键菜单逻辑。这个菜单由阅读器内部渲染，不是原生菜单。 */
  async function openAnnotationMenu(ids: string[]) {
    const params = Components.utils.cloneInto(
      { ids, x: 200, y: 200 },
      internal()._primaryView._iframeWindow,
    );
    view()._onOpenAnnotationContextMenu(params);
    return waitFor(
      () =>
        Array.from(
          reader._iframeWindow.document.querySelectorAll(".context-menu button") as any[],
        ).find((button: any) => button.textContent.includes(MENU_LABEL)),
      { label: "annotation menu item" },
    );
  }

  before(async function () {
    const parent = await createPaper("S4 paper");
    const path = PathUtils.join(Z().getTempDirectory().path, "p0-s4.pdf");
    await (globalThis as any).IOUtils.write(path, minimalPdf(3));
    attachment = await Z().Attachments.importFromFile({
      file: path,
      parentItemID: parent.id,
    });
    annotation = await createAnnotation(1, "annotated sentence");
    second = await createAnnotation(2, "second sentence");

    Z().Reader.registerEventListener("renderTextSelectionPopup", onSelectionPopup);
    Z().Reader.registerEventListener("createAnnotationContextMenu", onAnnotationMenu);

    reader = await Z().Reader.open(attachment.id, { pageIndex: 0 });
    await reader._initPromise;
    await waitFor(() => view()?._pdfPages?.[0]?.chars?.length, {
      timeout: 30000,
      label: "PDF text ready",
    }).catch(() => undefined);
    // 文字数据未必主动加载。等页面渲染完成后，再让选区逻辑按需读取。
    await waitFor(
      () =>
        view()._iframeWindow.PDFViewerApplication.pdfViewer.getPageView(0)?.renderingState ===
        3,
      { timeout: 30000, label: "page rendered" },
    );
    await waitFor(() => internal()._state.annotations?.length >= 2, {
      label: "annotations loaded",
    });
  });

  after(async function () {
    Z().Reader.unregisterEventListener("renderTextSelectionPopup", onSelectionPopup);
    Z().Reader.unregisterEventListener("createAnnotationContextMenu", onAnnotationMenu);
    if (reader?.tabID) (Zotero.getMainWindow() as any).Zotero_Tabs.close(reader.tabID);
    await flushNotes();
  });

  describe("选中文字弹窗", function () {
    let selection: any;

    it("能拿到原文和页码，但选区还没有标注 key", async function () {
      await dragSelect(0);
      selection = await waitFor(() => selectionEvents[selectionEvents.length - 1], {
        label: "selection popup event",
      });
      note("s4.selection", { ...selection, eventCount: selectionEvents.length });
      assert.deepEqual(handlerErrors, []);
      assert.match(selection.text, /sample result/);
      assert.strictEqual(selection.pageIndex, 0);
      assert.isUndefined(
        selection.id,
        "选区还不是已保存的标注，不应把它当作有 key 的证据",
      );
    });

    it("注入到弹窗的按钮可以点击，回调能拿到原文", async function () {
      const button = await waitFor(
        () => reader._iframeWindow.document.getElementById(POPUP_BUTTON),
        { label: "popup button" },
      );
      button.click();
      await waitFor(() => popupClicks.length > 0, { label: "popup click" });
      note("s4.popupClick", { text: popupClicks[0] });
      assert.match(popupClicks[0], /sample result/);
    });

    it("可以用选区创建真实标注，从而得到 key", async function () {
      const item = new (Z().Item)("annotation");
      item.libraryID = attachment.libraryID;
      item.parentID = attachment.id;
      item.annotationType = "highlight";
      item.annotationColor = "#ffd400";
      item.annotationText = selection.text;
      item.annotationComment = "";
      item.annotationPageLabel = selection.pageLabel ?? "1";
      item.annotationSortIndex = selection.sortIndex;
      item.annotationPosition = JSON.stringify({
        pageIndex: selection.pageIndex,
        rects: selection.rects,
      });
      await item.saveTx();
      const shown = await waitFor(
        () =>
          Array.from(internal()._state.annotations as any[]).some(
            (a: any) => a.id === item.key,
          ),
        { label: "annotation visible in reader" },
      );
      note("s4.createdFromSelection", { key: item.key, shown });
      assert.isTrue(shown);
    });
  });

  describe("标注右键菜单", function () {
    it("能拿到标注 key，并查到原文和页码", async function () {
      const menuItem: any = await openAnnotationMenu([annotation.key]);
      menuItem.click();
      await waitFor(() => menuCommands.length > 0, { label: "menu command" });
      internal().closeContextMenu();

      assert.deepEqual(handlerErrors, []);
      assert.deepEqual(menuCommands[0], [annotation.key]);
      const item = await Z().Items.getByLibraryAndKeyAsync(
        attachment.libraryID,
        menuCommands[0][0],
      );
      const resolved = {
        key: item.key,
        text: item.annotationText,
        pageLabel: item.annotationPageLabel,
        pageIndex: JSON.parse(item.annotationPosition).pageIndex,
        attachmentKey: item.parentItem.key,
      };
      note("s4.annotationMenu", resolved);
      assert.strictEqual(resolved.text, "annotated sentence");
      assert.strictEqual(resolved.pageIndex, 1);
      assert.strictEqual(resolved.attachmentKey, attachment.key);
    });

    it("多选时能拿到全部 key", async function () {
      const menuItem: any = await openAnnotationMenu([annotation.key, second.key]);
      menuItem.click();
      await waitFor(() => menuCommands.length > 1, { label: "second menu command" });
      internal().closeContextMenu();
      assert.sameMembers(menuCommands[1], [annotation.key, second.key]);
    });

    it("注销监听后不再触发", async function () {
      Z().Reader.unregisterEventListener("createAnnotationContextMenu", onAnnotationMenu);
      const before = contextMenuEvents;
      const params = Components.utils.cloneInto(
        { ids: [annotation.key], x: 200, y: 200 },
        internal()._primaryView._iframeWindow,
      );
      view()._onOpenAnnotationContextMenu(params);
      await Z().Promise.delay(500);
      const menuShown = !!reader._iframeWindow.document.querySelector(".context-menu");
      internal().closeContextMenu();
      assert.isTrue(menuShown, "菜单本身应正常打开");
      assert.strictEqual(contextMenuEvents, before);
    });
  });
});
