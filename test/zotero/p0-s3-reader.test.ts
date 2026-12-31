import { assert } from "chai";
import {
  Z,
  createPaper,
  flushNotes,
  minimalPdf,
  note,
  waitFor,
} from "./_helpers";

/** P0-S3：PDF 跳转。验证能否跳到标注、跳到页码，以及标注失效时如何识别。 */
describe("P0-S3 PDF 跳转", function () {
  this.timeout(90000);

  let attachment: any;
  let annotation: any;

  const IOUtils = () => (globalThis as any).IOUtils;

  async function createAnnotation(pageIndex: number) {
    const item = new (Z().Item)("annotation");
    item.libraryID = attachment.libraryID;
    item.parentID = attachment.id;
    item.annotationType = "highlight";
    item.annotationColor = "#ffd400";
    item.annotationText = "sample result";
    item.annotationComment = "";
    item.annotationPageLabel = String(pageIndex + 1);
    item.annotationSortIndex = `${String(pageIndex).padStart(5, "0")}|000000|00000`;
    item.annotationPosition = JSON.stringify({
      pageIndex,
      rects: [[72, 700, 300, 724]],
    });
    await item.saveTx();
    return item;
  }

  /** 读取阅读器内部状态。这些字段不是公开接口，只用于观察结果。 */
  function viewState(reader: any) {
    const state = reader._internalReader?._state ?? {};
    return {
      pageIndex: state.primaryViewStats?.pageIndex,
      selectedAnnotationIDs: state.selectedAnnotationIDs
        ? Array.from(state.selectedAnnotationIDs)
        : undefined,
    };
  }

  before(async function () {
    const parent = await createPaper("S3 paper");
    const path = PathUtils.join(Z().getTempDirectory().path, "p0-s3.pdf");
    await IOUtils().write(path, minimalPdf(5));
    attachment = await Z().Attachments.importFromFile({
      file: path,
      parentItemID: parent.id,
    });
    annotation = await createAnnotation(3);
  });

  after(async function () {
    await flushNotes();
  });

  async function closeReader(reader: any) {
    const tabs = (Zotero.getMainWindow() as any).Zotero_Tabs;
    if (reader?.tabID) tabs.close(reader.tabID);
  }

  it("可以按页码打开", async function () {
    const reader = await Z().Reader.open(attachment.id, { pageIndex: 2 });
    await reader._initPromise;
    const state = await waitFor(
      () => {
        const s = viewState(reader);
        return s.pageIndex === 2 ? s : null;
      },
      { label: "reader at page 2" },
    ).catch(() => viewState(reader));
    note("s3.page", state);
    await closeReader(reader);
    assert.strictEqual(state.pageIndex, 2);
  });

  it("可以按标注 key 打开并选中标注", async function () {
    const reader = await Z().Reader.open(attachment.id, { annotationID: annotation.key });
    await reader._initPromise;
    const state = await waitFor(
      () => {
        const s = viewState(reader);
        // 选中状态先于页码状态更新，两者都到位才算跳转完成。
        return s.selectedAnnotationIDs?.includes(annotation.key) && s.pageIndex === 3
          ? s
          : null;
      },
      { label: "annotation selected" },
    ).catch(() => viewState(reader));
    note("s3.annotation", { key: annotation.key, ...state });
    await closeReader(reader);
    assert.include(state.selectedAnnotationIDs ?? [], annotation.key);
    assert.strictEqual(state.pageIndex, 3);
  });

  it("阅读器已打开时可以用 navigate 跳转", async function () {
    const reader = await Z().Reader.open(attachment.id, { pageIndex: 0 });
    await reader._initPromise;
    await reader.navigate({ pageIndex: 4 });
    const state = await waitFor(
      () => {
        const s = viewState(reader);
        return s.pageIndex === 4 ? s : null;
      },
      { label: "navigate to page 4" },
    ).catch(() => viewState(reader));
    note("s3.navigate", state);
    await closeReader(reader);
    assert.strictEqual(state.pageIndex, 4);
  });

  it("标注被删除后，事先按 key 查询就能发现失效", async function () {
    const doomed = await createAnnotation(1);
    const key = doomed.key;
    await doomed.eraseTx();
    const found = await Z().Items.getByLibraryAndKeyAsync(attachment.libraryID, key);

    let openError: string | undefined;
    let state: unknown;
    try {
      const reader = await Z().Reader.open(attachment.id, { annotationID: key });
      await reader._initPromise;
      await Z().Promise.delay(1000);
      state = viewState(reader);
      await closeReader(reader);
    } catch (e) {
      openError = String(e);
    }
    note("s3.deletedAnnotation", { found, openError, state });
    assert.isFalse(found);
  });

  it("附件文件缺失时能够识别", async function () {
    const parent = await createPaper("S3 missing file");
    const path = PathUtils.join(Z().getTempDirectory().path, "p0-s3-missing.pdf");
    await IOUtils().write(path, minimalPdf(1));
    const att = await Z().Attachments.importFromFile({
      file: path,
      parentItemID: parent.id,
    });
    await IOUtils().remove(await att.getFilePathAsync());
    const exists = await att.fileExists();
    note("s3.missingFile", { exists });
    assert.isFalse(exists);
  });
});
