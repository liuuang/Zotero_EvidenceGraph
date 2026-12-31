import type { PaperKey } from "./model";

/** 来源状态（P0-S7）。Notifier 不能作为唯一依据，打开项目时要全量校验。 */
export const SOURCE_STATUSES = [
  "ok",
  "trashed",
  "parent-trashed",
  "merged",
  "erased",
  "file-missing",
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export interface SourceHealth {
  status: SourceStatus;
  /** 问题出在哪一层：文献、附件还是标注。 */
  scope: "paper" | "attachment" | "annotation";
  /** status 为 merged 时接管的文献。只作建议，由用户确认后才改绑。 */
  replacedBy?: PaperKey;
}

export interface EvidenceLocator {
  paper: PaperKey;
  attachmentKey?: string | null;
  annotationKey?: string | null;
  pageIndex?: number | null;
}

/** 批量定位结果：每一篇文献都要有去向，保证不会静默漏选。 */
export interface LocateReport {
  library: PaperKey["library"] | null;
  selected: PaperKey[];
  /** 属于其他文献库，需要按库分组后再次定位。 */
  otherLibrary: PaperKey[];
  /** 在回收站中。与正常条目一起定位时不会被选中。 */
  trashed: PaperKey[];
  /** 条目存在，但选中后未能在列表中读回。 */
  notVisible: PaperKey[];
  /** 条目已删除或无权访问，需要进入修复流程。 */
  missing: PaperKey[];
}

export type OpenSourceResult =
  | {
      status: "opened";
      via: "annotation" | "page" | "attachment";
      /** 首选的定位方式失效，已降级。必须告知用户。 */
      degraded?: "annotation";
    }
  | { status: "broken"; reason: "item" | "attachment" | "annotation" };

/** 从标注或选区得到的证据草稿，尚未写入数据库。 */
export interface EvidenceDraft {
  paper: PaperKey;
  attachmentKey: string | null;
  annotationKey: string | null;
  pageIndex: number | null;
  pageLabel: string | null;
  quote: string;
  title: string;
}
