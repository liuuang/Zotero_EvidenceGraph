import { editionLocale } from "../domain/language";
import { annotationSortIndex } from "../domain/annotationSort";
import type { LibraryKey, PaperKey, PaperSnapshot } from "../domain/model";
import type {
  EvidenceDraft,
  EvidenceLocator,
  LocateReport,
  OpenSourceResult,
  SourceHealth,
} from "../domain/source";
import type {
  PagePreviewSource,
  PaperDetails,
  PaperSummary,
  ZoteroAdapter,
} from "./ZoteroAdapter";

/* zotero-types 对这些接口声明不全，这里集中使用最小的动态访问。 */
const Z = () => Zotero as unknown as Record<string, any>;
const mainWindow = () => Zotero.getMainWindow() as unknown as Record<string, any>;

export function libraryIdOf(library: LibraryKey): number | null {
  if (library === "u") return Z().Libraries.userLibraryID;
  const groupID = Number(library.slice(2));
  return Z().Groups.getLibraryIDFromGroupID(groupID) || null;
}

/** 本机 libraryID 转成可迁移的 key。订阅源等不支持的库返回 null。 */
export function libraryKeyOf(libraryID: number): LibraryKey | null {
  if (libraryID === Z().Libraries.userLibraryID) return "u";
  const library = Z().Libraries.get(libraryID);
  if (library?.libraryType !== "group") return null;
  return `g:${Z().Groups.getGroupIDFromLibraryID(libraryID)}`;
}

async function getItem(library: LibraryKey, key: string): Promise<any | null> {
  const libraryID = libraryIdOf(library);
  if (libraryID === null) return null;
  return (await Z().Items.getByLibraryAndKeyAsync(libraryID, key)) || null;
}

function topLevel(item: any): any {
  let current = item;
  while (current.parentItem) current = current.parentItem;
  return current;
}

export function paperKeyOf(item: any): PaperKey | null {
  const library = libraryKeyOf(item.libraryID);
  return library ? { library, itemKey: item.key } : null;
}

function snapshotOf(item: any): PaperSnapshot {
  const field = (name: string) => {
    try {
      return String(item.getField(name) ?? "");
    } catch {
      return "";
    }
  };
  return {
    title: field("title"),
    creators: field("firstCreator"),
    year: field("date").slice(0, 4)
      ? String(item.getField("date", true, true)).slice(0, 4)
      : "",
    publication: field("publicationTitle"),
    doi: field("DOI"),
  };
}

/** 沿父条目向上查：把文献移入回收站时，附件和标注自身的 deleted 仍是 false（P0-S7）。 */
function trashState(item: any): "ok" | "trashed" | "parent-trashed" {
  if (item.deleted) return "trashed";
  for (let parent = item.parentItem; parent; parent = parent.parentItem) {
    if (parent.deleted) return "parent-trashed";
  }
  return "ok";
}

/** 连续合并时逐级追踪，返回最终接管的文献（P0-S7）。 */
async function replacementOf(item: any): Promise<any | null> {
  const seen = new Set<number>([item.id]);
  let current = item;
  let result: any = null;
  for (;;) {
    const uri = Z().URI.getItemURI(current);
    const successors: any[] = await Z().Relations.getByPredicateAndObject(
      "item",
      Z().Relations.replacedItemPredicate,
      uri,
    );
    const next = successors?.find((candidate) => !seen.has(candidate.id));
    if (!next) return result;
    seen.add(next.id);
    result = next;
    current = next;
  }
}

/** 同步库里的文件可能只是还没下载，Zotero 会在打开时按需下载，这不算文件缺失。 */
function canDownload(attachment: any): boolean {
  try {
    return (
      !!attachment.isStoredFileAttachment?.() &&
      !!attachment.attachmentSyncedHash &&
      !!Z().Sync.Storage.Local.getEnabledForLibrary(attachment.libraryID)
    );
  } catch {
    return false;
  }
}

async function fileAvailable(attachment: any): Promise<boolean> {
  return (await attachment.fileExists()) || canDownload(attachment);
}

/** 打开前确保文件在本地，流程同 ZoteroPane.viewAttachment。Reader.open 自己不会下载。 */
async function ensureFile(attachment: any): Promise<boolean> {
  if (await attachment.fileExists()) return true;
  if (!canDownload(attachment)) return false;
  try {
    await Z().Sync.Runner.downloadFile(attachment);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
  return attachment.fileExists();
}

/**
 * 文献已被彻底删除时（比如被合并后，回收站自动清空），它的标注可能还在接管文献下。
 * 此时证据仍可打开，不能判为已删除。
 */
async function replacementOfErased(library: LibraryKey, annotationKey?: string | null) {
  if (!annotationKey) return null;
  const annotation = await getItem(library, annotationKey);
  if (!annotation?.isAnnotation?.() || trashState(annotation) !== "ok") return null;
  return paperKeyOf(topLevel(annotation));
}

function annotationPageIndex(annotation: any): number | null {
  try {
    const value = JSON.parse(annotation.annotationPosition).pageIndex;
    return Number.isInteger(value) ? value : null;
  } catch {
    return null;
  }
}

export class ZoteroAdapterImpl implements ZoteroAdapter {
  /** 只在用户主动打开教程时导入插件自带 PDF；复用本机记录，避免重复导入。 */
  async ensureExamplePaper(
    title: string,
  ): Promise<PaperKey & { title: string; attachmentKey: string }> {
    const english = editionLocale === "en-US";
    const pref = english ? "extensions.zotero.researchgraph.examplePaper.en-US" : "extensions.zotero.researchgraph.examplePaper";
    const stored = Z().Prefs.get(pref, true);
    let item = typeof stored === "string" ? await getItem("u", stored) : null;
    if (item?.deleted) item = null;
    if (item) {
      for (const id of item.getAttachments()) {
        const attachment = await Z().Items.getAsync(id);
        if (
          !attachment.deleted &&
          attachment.attachmentContentType === "application/pdf" &&
          (await attachment.fileExists())
        )
          return {
            library: "u",
            itemKey: item.key,
            title,
            attachmentKey: attachment.key,
          };
      }
    }
    if (!item) {
      item = new (Z().Item)("document");
      item.libraryID = Z().Libraries.userLibraryID;
      item.setField("title", title);
      await item.saveTx();
      Z().Prefs.set(pref, item.key, true);
    }
    const temp = PathUtils.join(PathUtils.tempDir, `researchgraph-guide-${item.key}.pdf`);
    const filename = english ? "researchgraph-guide-en-US.pdf" : "researchgraph-guide.pdf";
    const response = await fetch(`chrome://researchgraph/content/example/${filename}`);
    if (!response.ok) throw new Error("Bundled tutorial PDF unavailable");
    await (globalThis as any).IOUtils.write(
      temp,
      new Uint8Array(await response.arrayBuffer()),
    );
    try {
      const attachment = await Z().Attachments.importFromFile({
        file: temp,
        parentItemID: item.id,
      });
      return { library: "u", itemKey: item.key, title, attachmentKey: attachment.key };
    } finally {
      await (globalThis as any).IOUtils.remove(temp, { ignoreAbsent: true });
    }
  }

  private picker: any = null;

  libraryName(library: LibraryKey): string | null {
    const id = libraryIdOf(library);
    return id === null ? null : Z().Libraries.getName(id);
  }

  async getSnapshot(paper: PaperKey): Promise<PaperSnapshot | null> {
    const item = await getItem(paper.library, paper.itemKey);
    return item ? snapshotOf(item) : null;
  }

  async searchPapers(
    query: string,
    limit: number,
    library?: LibraryKey,
  ): Promise<PaperSummary[]> {
    const libraryIDs: number[] = library
      ? [libraryIdOf(library)].flatMap((id) => (id === null ? [] : [id]))
      : Z()
          .Libraries.getAll()
          .map((entry: any) => entry.libraryID)
          .filter((id: number) => libraryKeyOf(id) !== null);
    const found: PaperSummary[] = [];
    for (const libraryID of libraryIDs) {
      const search = new (Z().Search)();
      search.libraryID = libraryID;
      // 这个条件会自动排除附件和标注这些子条目（search.js:369）。
      search.addCondition("quicksearch-titleCreatorYear", "contains", query);
      const ids: number[] = await search.search();
      const items: any[] = await Z().Items.getAsync(ids);
      for (const item of items) {
        if (found.length >= limit) return found;
        if (!item.isRegularItem() || item.deleted) continue;
        const key = paperKeyOf(item);
        if (key) found.push({ ...key, ...snapshotOf(item) });
      }
    }
    return found;
  }

  async getPaperDetails(paper: PaperKey): Promise<PaperDetails | null> {
    const item = await getItem(paper.library, paper.itemKey);
    if (!item?.isRegularItem?.()) return null;
    await item.loadAllData();
    const attachments: PaperDetails["attachments"] = [];
    const annotations: PaperDetails["annotations"] = [];
    const children: any[] = await Z().Items.getAsync(item.getAttachments());
    for (const attachment of children) {
      await attachment.loadAllData();
      attachments.push({
        key: attachment.key,
        title: attachment.getField("title"),
        contentType: attachment.attachmentContentType ?? "",
        fileExists: await fileAvailable(attachment),
      });
      if (!attachment.isFileAttachment()) continue;
      for (const annotation of attachment.getAnnotations() as any[]) {
        annotations.push({
          key: annotation.key,
          attachmentKey: attachment.key,
          type: annotation.annotationType,
          text: annotation.annotationText ?? "",
          comment: annotation.annotationComment ?? "",
          pageIndex: annotationPageIndex(annotation),
          pageLabel: annotation.annotationPageLabel || null,
        });
      }
    }
    return {
      ...paper,
      ...snapshotOf(item),
      itemType: Z().ItemTypes.getName(item.itemTypeID),
      abstract: item.getField("abstractNote") ?? "",
      attachments,
      annotations,
    };
  }

  async readPaperText(
    paper: PaperKey,
    attachmentKey?: string,
  ): Promise<{ attachmentKey: string; text: string } | null> {
    const item = await getItem(paper.library, paper.itemKey);
    if (!item?.isRegularItem?.()) return null;
    let attachment: any;
    if (attachmentKey) {
      const candidate = await getItem(paper.library, attachmentKey);
      // 附件 key 也可能属于别的文献，不能借此读到其他内容。
      if (candidate?.parentItemID !== item.id || !candidate.isAttachment()) return null;
      attachment = candidate;
    } else {
      attachment = await item.getBestAttachment();
    }
    if (!attachment || !(await ensureFile(attachment))) return null;
    return { attachmentKey: attachment.key, text: await attachment.attachmentText };
  }

  async getSelectedPapers(): Promise<PaperKey[]> {
    // 工作台在自己的标签页里调用：不传 libraryTabOnly 时，非文献库标签页一律返回空。
    const items: any[] = mainWindow().ZoteroPane.getSelectedItems(false, {
      libraryTabOnly: true,
    });
    return this.papersFromItems(items);
  }

  async pickPapers(multiple: boolean): Promise<PaperKey[]> {
    if (this.picker && !this.picker.closed) {
      this.picker.focus();
      return [];
    }
    const io: Record<string, any> = {
      dataIn: null,
      dataOut: null,
      deferred: Z().Promise.defer(),
      itemTreeID: "researchgraph-select-items",
      multiSelect: multiple,
      singleSelection: !multiple,
      onlyRegularItems: true,
    };
    // 不用 modal：模态窗口会在消息桥的调用栈里嵌套事件循环。关闭时由 deferred 通知。
    this.picker = mainWindow().openDialog(
      "chrome://zotero/content/selectItemsDialog.xhtml",
      "",
      "chrome,dialog=no,centerscreen,resizable=yes",
      io,
    );
    await io.deferred.promise;
    this.picker = null;
    const ids: number[] = io.dataOut ?? [];
    return this.papersFromItems(ids.map((id) => Z().Items.get(id)));
  }

  /** 从阅读器拖来的选区或标注生成证据草稿；选区会先建成真实高亮，只读库跳过。 */
  async draftsFromDroppedAnnotations(annotations: readonly any[]): Promise<EvidenceDraft[]> {
    const drafts: EvidenceDraft[] = [];
    for (const annotation of annotations) {
      const attachment = Z().Items.get(annotation?.attachmentItemID);
      if (!attachment) continue;
      const existing = annotation.id && Z().Items.getByLibraryAndKey(attachment.libraryID, annotation.id);
      if (existing) {
        const draft = await this.draftFromAnnotation(attachment.libraryID, annotation.id);
        if (draft) drafts.push(draft);
      } else if (this.isEditable(attachment.id) && annotation.text && annotation.position) {
        const draft = await this.highlightFromSelection(attachment.id, {
          text: annotation.text,
          color: annotation.color ?? "#ffd400",
          pageLabel: annotation.pageLabel,
          sortIndex: annotation.sortIndex,
          position: annotation.position,
        });
        if (draft) drafts.push(draft);
      }
    }
    return drafts;
  }

  /** 拖来的 Zotero 条目和电脑上的 PDF；PDF 先导入“我的文库”，挂在一个以文件名为题的条目下。 */
  async papersFromDrop(itemIds: readonly number[], paths: readonly string[]): Promise<PaperKey[]> {
    const items: any[] = itemIds.map((id) => Z().Items.get(id)).filter(Boolean);
    for (const path of paths) {
      if (!/\.pdf$/i.test(path)) continue;
      const parent = new (Z().Item)("document");
      parent.libraryID = Z().Libraries.userLibraryID;
      parent.setField("title", path.replace(/^.*[\\/]/, "").replace(/\.pdf$/i, ""));
      await parent.saveTx();
      await Z().Attachments.importFromFile({ file: path, parentItemID: parent.id });
      items.push(parent);
    }
    return this.papersFromItems(items);
  }

  /** 选中附件或笔记时取其所属文献；独立的笔记和无法引用的条目跳过。 */
  papersFromItems(items: readonly any[]): PaperKey[] {
    const found = new Map<string, PaperKey>();
    for (const item of items) {
      const top = topLevel(item);
      if (!top.isRegularItem()) continue;
      const key = paperKeyOf(top);
      if (key) found.set(`${key.library}/${key.itemKey}`, key);
    }
    return [...found.values()];
  }

  async locatePapers(
    papers: readonly PaperKey[],
    library?: LibraryKey,
  ): Promise<LocateReport> {
    const report: LocateReport = {
      library: null,
      selected: [],
      otherLibrary: [],
      trashed: [],
      notVisible: [],
      missing: [],
    };
    const byLibrary = new Map<LibraryKey, { paper: PaperKey; item: any }[]>();
    for (const paper of papers) {
      const item = await getItem(paper.library, paper.itemKey);
      if (!item) {
        report.missing.push(paper);
        continue;
      }
      const group = byLibrary.get(paper.library) ?? [];
      group.push({ paper, item });
      byLibrary.set(paper.library, group);
    }
    if (byLibrary.size === 0) return report;

    const target = this.chooseLibrary(byLibrary, library);
    report.library = target;
    for (const [key, group] of byLibrary) {
      if (key !== target) report.otherLibrary.push(...group.map((g) => g.paper));
    }

    const group = byLibrary.get(target) ?? [];
    const live = group.filter((g) => trashState(g.item) === "ok");
    const trashed = group.filter((g) => trashState(g.item) !== "ok");
    report.trashed = trashed.map((g) => g.paper);

    // 正常条目和回收站条目不能同屏：只有全部在回收站时才切到回收站视图（P0-S2）。
    const toSelect = live.length > 0 ? live : trashed;
    if (toSelect.length === 0) return report;
    const onlyTrashed = live.length === 0;

    const win = mainWindow();
    win.Zotero_Tabs.select("zotero-pane");
    const ids = toSelect.map((g) => g.item.id as number);
    // selectItems 的返回值不可信（P0-S2），必须读回比对。
    await win.ZoteroPane.selectItems(ids);
    let selected = new Set<number>(win.ZoteroPane.getSelectedItems(true));
    if (live.length > 0 && !ids.every((id) => selected.has(id))) {
      await win.ZoteroPane.selectItems(ids, { inLibraryRoot: true });
      selected = new Set<number>(win.ZoteroPane.getSelectedItems(true));
    }
    if (onlyTrashed) {
      // 已切到回收站视图：选中的仍归入 trashed，提示用户它们在回收站。每篇只有一个去向。
      report.trashed = toSelect
        .filter((g) => selected.has(g.item.id))
        .map((g) => g.paper);
      report.notVisible = toSelect
        .filter((g) => !selected.has(g.item.id))
        .map((g) => g.paper);
      return report;
    }
    for (const entry of toSelect) {
      (selected.has(entry.item.id) ? report.selected : report.notVisible).push(
        entry.paper,
      );
    }
    return report;
  }

  private chooseLibrary(
    byLibrary: Map<LibraryKey, unknown[]>,
    requested?: LibraryKey,
  ): LibraryKey {
    if (requested && byLibrary.has(requested)) return requested;
    const current: number[] = mainWindow().ZoteroPane.getSelectedLibraryIDs?.() ?? [];
    for (const libraryID of current) {
      const key = libraryKeyOf(libraryID);
      if (key && byLibrary.has(key)) return key;
    }
    let best: LibraryKey | null = null;
    let size = -1;
    for (const [key, group] of byLibrary) {
      if (group.length > size) {
        best = key;
        size = group.length;
      }
    }
    return best!;
  }

  async openSource(locator: EvidenceLocator): Promise<OpenSourceResult> {
    const { paper, annotationKey, attachmentKey, pageIndex } = locator;
    const item = await getItem(paper.library, paper.itemKey);
    // 合并后文献可能进了回收站，但标注还在接管文献下，所以这里不判断 deleted。
    if (!item && !annotationKey) return { status: "broken", reason: "item" };

    // 用已删除标注的 key 打开不报错、只停在第 1 页（P0-S3），所以必须先查。
    let degraded: "annotation" | undefined;
    if (annotationKey) {
      const annotation = await getItem(paper.library, annotationKey);
      if (annotation?.isAnnotation?.() && annotation.parentItem) {
        const attachment = annotation.parentItem;
        if (!(await ensureFile(attachment)))
          return { status: "broken", reason: "attachment" };
        await Z().Reader.open(attachment.id, { annotationID: annotation.key });
        return { status: "opened", via: "annotation" };
      }
      if (!item) return { status: "broken", reason: "item" };
      if (pageIndex === null || pageIndex === undefined) {
        return { status: "broken", reason: "annotation" };
      }
      degraded = "annotation";
    }

    const attachment = await this.findAttachment(item, paper.library, attachmentKey);
    if (!attachment || !(await ensureFile(attachment))) {
      return { status: "broken", reason: "attachment" };
    }
    if (pageIndex !== null && pageIndex !== undefined) {
      await Z().Reader.open(attachment.id, { pageIndex });
      return degraded
        ? { status: "opened", via: "page", degraded }
        : { status: "opened", via: "page" };
    }
    await Z().Reader.open(attachment.id);
    return { status: "opened", via: "attachment" };
  }

  async previewSource(locator: EvidenceLocator): Promise<PagePreviewSource | null> {
    const item = await getItem(locator.paper.library, locator.paper.itemKey);
    if (!item || item.deleted) return null;
    // 有标注时以标注所在的附件、页和高亮框为准。
    let annotation: any = null;
    if (locator.annotationKey) {
      const candidate = await getItem(locator.paper.library, locator.annotationKey);
      if (candidate?.isAnnotation?.() && !candidate.deleted) annotation = candidate;
    }
    const attachment = annotation
      ? Z().Items.get(annotation.parentItemID)
      : await this.findAttachment(item, locator.paper.library, locator.attachmentKey);
    if (!attachment?.isPDFAttachment?.() || !(await attachment.fileExists())) return null;
    const path = await attachment.getFilePathAsync();
    if (!path) return null;

    let pageIndex = locator.pageIndex ?? 0;
    let rects: number[][] = [];
    if (annotation) {
      try {
        const position = JSON.parse(annotation.annotationPosition);
        if (Number.isInteger(position.pageIndex)) pageIndex = position.pageIndex;
        if (Array.isArray(position.rects)) {
          rects = position.rects.filter(
            (r: unknown) =>
              Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === "number"),
          );
        }
      } catch {
        // 位置格式不认识时只显示整页。
      }
    }
    const pageKnown = annotation !== null || typeof locator.pageIndex === "number";
    return { url: Z().File.pathToFileURI(path), pageIndex, rects, pageKnown };
  }

  /** 附件 key 用时重新确认，合并后可能已过期（P0-S7）。 */
  private async findAttachment(
    item: any,
    library: LibraryKey,
    attachmentKey?: string | null,
  ): Promise<any | null> {
    if (attachmentKey) {
      const saved = await getItem(library, attachmentKey);
      if (saved?.isAttachment?.() && !saved.deleted) return saved;
    }
    if (item.isAttachment?.()) return item;
    return (await item.getBestAttachment()) || null;
  }

  async checkSource(locator: EvidenceLocator): Promise<SourceHealth> {
    const { paper, annotationKey, attachmentKey } = locator;
    const item = await getItem(paper.library, paper.itemKey);
    if (!item) {
      const replacedBy = await replacementOfErased(paper.library, annotationKey);
      return replacedBy
        ? { status: "merged", scope: "paper", replacedBy }
        : { status: "erased", scope: "paper" };
    }

    const state = trashState(item);
    if (state !== "ok") {
      const successor = await replacementOf(item);
      const replacedBy = successor ? paperKeyOf(topLevel(successor)) : null;
      if (replacedBy) return { status: "merged", scope: "paper", replacedBy };
      return { status: state, scope: "paper" };
    }

    if (annotationKey) {
      const annotation = await getItem(paper.library, annotationKey);
      if (!annotation) return { status: "erased", scope: "annotation" };
      const annotationState = trashState(annotation);
      if (annotationState !== "ok")
        return { status: annotationState, scope: "annotation" };
      if (annotation.parentItem && !(await fileAvailable(annotation.parentItem))) {
        return { status: "file-missing", scope: "attachment" };
      }
      return { status: "ok", scope: "annotation" };
    }

    if (attachmentKey) {
      const attachment = await getItem(paper.library, attachmentKey);
      if (!attachment) return { status: "erased", scope: "attachment" };
      const attachmentState = trashState(attachment);
      if (attachmentState !== "ok")
        return { status: attachmentState, scope: "attachment" };
      if (!(await fileAvailable(attachment))) {
        return { status: "file-missing", scope: "attachment" };
      }
    }
    return { status: "ok", scope: "paper" };
  }

  /** 按 key 读取标注，生成证据草稿。 */
  async draftFromAnnotation(
    libraryID: number,
    key: string,
  ): Promise<EvidenceDraft | null> {
    const annotation = await Z().Items.getByLibraryAndKeyAsync(libraryID, key);
    if (!annotation?.isAnnotation?.()) return null;
    const attachment = annotation.parentItem;
    const paperItem = topLevel(annotation);
    const paper = paperKeyOf(paperItem);
    if (!paper) return null;
    let pageIndex: number | null = null;
    try {
      const value = JSON.parse(annotation.annotationPosition).pageIndex;
      if (typeof value === "number") pageIndex = value;
    } catch {
      // EPUB、网页快照的位置没有 pageIndex。
    }
    return {
      paper,
      attachmentKey: attachment?.key ?? null,
      annotationKey: annotation.key,
      pageIndex,
      pageLabel: annotation.annotationPageLabel || null,
      quote: annotation.annotationText || annotation.annotationComment || "",
      title: snapshotOf(paperItem).title,
    };
  }

  /**
   * 选区不是标注：先创建真实高亮取得 key（P0-S4）。
   * 和我们的库没有共同事务，所以先写 Zotero；失败时留下的高亮是无害的（P0-S6）。
   */
  async highlightFromSelection(
    attachmentID: number,
    selection: any,
  ): Promise<EvidenceDraft | null> {
    const attachment = await Z().Items.getAsync(attachmentID);
    if (!attachment) return null;
    const item = new (Z().Item)("annotation");
    item.libraryID = attachment.libraryID;
    item.parentID = attachment.id;
    item.annotationType = "highlight";
    item.annotationColor = selection.color ?? "#ffd400";
    item.annotationText = selection.text ?? "";
    item.annotationComment = "";
    item.annotationPageLabel = selection.pageLabel ?? "";
    item.annotationSortIndex = annotationSortIndex(attachment.attachmentReaderType ?? "pdf", selection.sortIndex, selection.position);
    item.annotationPosition = JSON.stringify(selection.position);
    await item.saveTx();
    return this.draftFromAnnotation(attachment.libraryID, item.key);
  }

  /** 当前库不可写时不能创建高亮（只读群组库）。 */
  isEditable(attachmentID: number): boolean {
    const item = Z().Items.get(attachmentID);
    return !!item && Z().Libraries.get(item.libraryID)?.editable !== false;
  }
}
