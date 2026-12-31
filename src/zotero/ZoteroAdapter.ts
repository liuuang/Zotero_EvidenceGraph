import type { LibraryKey, PaperKey, PaperSnapshot } from "../domain/model";
import type {
  EvidenceDraft,
  EvidenceLocator,
  LocateReport,
  OpenSourceResult,
  SourceHealth,
} from "../domain/source";

export interface PaperSummary extends PaperKey, PaperSnapshot {}

export interface PaperDetails extends PaperSummary {
  itemType: string;
  abstract: string;
  attachments: { key: string; title: string; contentType: string; fileExists: boolean }[];
  annotations: {
    key: string;
    attachmentKey: string;
    type: string;
    text: string;
    comment: string;
    pageIndex: number | null;
    pageLabel: string | null;
  }[];
}

/**
 * 插件访问 Zotero 文献数据的唯一入口。业务代码只依赖这个接口，
 * 这样 Zotero 升级时只改这一层，业务逻辑也能脱离 Zotero 做单元测试。
 */
export interface ZoteroAdapter {
  /** 按库分组后定位；不传 library 时优先当前库，否则文献最多的库。 */
  locatePapers(papers: readonly PaperKey[], library?: LibraryKey): Promise<LocateReport>;
  openSource(locator: EvidenceLocator): Promise<OpenSourceResult>;
  checkSource(locator: EvidenceLocator): Promise<SourceHealth>;
  getSnapshot(paper: PaperKey): Promise<PaperSnapshot | null>;
  getSelectedPapers(): Promise<PaperKey[]>;
  /** 打开 Zotero 的文献选择窗口。取消或窗口已打开时返回空数组。 */
  pickPapers(multiple: boolean): Promise<PaperKey[]>;
  draftsFromDroppedAnnotations(annotations: readonly unknown[]): Promise<EvidenceDraft[]>;
  papersFromDrop(itemIds: readonly number[], paths: readonly string[]): Promise<PaperKey[]>;
  libraryName(library: LibraryKey): string | null;
  /** 不传 library 时搜索所有文献库。 */
  searchPapers(query: string, limit: number, library?: LibraryKey): Promise<PaperSummary[]>;
  getPaperDetails(paper: PaperKey): Promise<PaperDetails | null>;
  /** 没有可读附件时返回 null。文件还没下载时会先下载。 */
  readPaperText(
    paper: PaperKey,
    attachmentKey?: string,
  ): Promise<{ attachmentKey: string; text: string } | null>;
  /**
   * 悬停预览用：本机已有的 PDF 文件地址、要显示的页（0 起）和高亮框（PDF 坐标）。
   * 只看本机文件，不下载；没有 PDF 时返回 null。
   */
  previewSource(locator: EvidenceLocator): Promise<PagePreviewSource | null>;
}

export interface PagePreviewSource {
  url: string;
  pageIndex: number;
  /** 标注的高亮框 [x1, y1, x2, y2]，PDF 坐标（原点在左下）。没有标注时为空。 */
  rects: number[][];
  /** 页是否确定（有标注或记录了页码）。不确定时预览会按摘录原文去 PDF 里找。 */
  pageKnown: boolean;
}

/** 与业务无关的工具，不进接口：这些只给 zotero/ 内部入口用。 */
export type { EvidenceDraft };
