import type { Evidence, EvidenceLink, GraphEdge, GraphNode, PaperLink, Project } from "./model";

/** 项目在某个版本的内容。每一批操作结束后的状态都是一个可以回到的版本。 */
export interface VersionState {
  project: Project | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  paperLinks: PaperLink[];
  evidence: Evidence[];
  evidenceLinks: EvidenceLink[];
}

export const EMPTY_VERSION: VersionState = {
  project: null,
  nodes: [],
  edges: [],
  paperLinks: [],
  evidence: [],
  evidenceLinks: [],
};

/** 人工保存或 AI 自动记录的版本，相当于 Git 的 Commit。内容由 op_log 反推，这里只存说明和布局。 */
export interface VersionCommit {
  id: number;
  projectId: string;
  batchId: number;
  message: string;
  frozen: boolean;
  author: "human" | "ai";
  at: number;
}

export type VersionEntity = "project" | "node" | "edge" | "paperLink" | "evidence" | "evidenceLink";

export interface VersionChange {
  entity: VersionEntity;
  id: string;
  action: "added" | "removed" | "changed";
  title: string;
  fields: { field: string; before: unknown; after: unknown }[];
}

/** 每次写入都会变的字段，不代表内容变化。 */
const IGNORED_FIELDS = new Set(["createdAt", "updatedAt", "deletedAt"]);

function titleOf(row: Record<string, unknown>): string {
  for (const field of ["title", "finding", "quote", "type", "relation"]) {
    if (typeof row[field] === "string" && row[field]) return row[field] as string;
  }
  return "";
}

function diffRows(
  entity: VersionEntity,
  from: readonly { id: string }[],
  to: readonly { id: string }[],
): VersionChange[] {
  const before = new Map(from.map((row) => [row.id, row as unknown as Record<string, unknown>]));
  const after = new Map(to.map((row) => [row.id, row as unknown as Record<string, unknown>]));
  const changes: VersionChange[] = [];
  for (const [id, row] of after) {
    const old = before.get(id);
    if (!old) {
      changes.push({ entity, id, action: "added", title: titleOf(row), fields: [] });
      continue;
    }
    const fields = Object.keys(row).flatMap((field) =>
      IGNORED_FIELDS.has(field) || old[field] === row[field]
        ? []
        : [{ field, before: old[field], after: row[field] }],
    );
    if (fields.length > 0) {
      changes.push({ entity, id, action: "changed", title: titleOf(row), fields });
    }
  }
  for (const [id, row] of before) {
    if (!after.has(id)) {
      changes.push({ entity, id, action: "removed", title: titleOf(row), fields: [] });
    }
  }
  return changes;
}

export function diffVersions(from: VersionState, to: VersionState): VersionChange[] {
  return [
    ...diffRows(
      "project",
      from.project ? [from.project] : [],
      to.project ? [to.project] : [],
    ),
    ...diffRows("node", from.nodes, to.nodes),
    ...diffRows("edge", from.edges, to.edges),
    ...diffRows("paperLink", from.paperLinks, to.paperLinks),
    ...diffRows("evidence", from.evidence, to.evidence),
    ...diffRows("evidenceLink", from.evidenceLinks, to.evidenceLinks),
  ];
}

/**
 * 生成 CSV。表格软件会把 = + - @ 开头的内容当公式执行，
 * 而摘录的文献内容什么都可能有，所以这些单元格前面加单引号。
 */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  // 开头的 BOM 让 Excel 按 UTF-8 打开，否则中文会乱码。
  return `﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
