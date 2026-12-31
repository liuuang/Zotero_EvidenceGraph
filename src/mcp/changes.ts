import type { LibraryKey, Operation, PaperKey } from "../domain/model";
import { ValidationError, isLibraryKey } from "../domain/model";
import { hierarchyRelation } from "../domain/structure";
import type { ProjectGraph } from "../services/GraphRepository";
import type { ZoteroAdapter } from "../zotero/ZoteroAdapter";
import {
  CUSTOM_FIELD_PATTERN,
  FIELD_VALUE_LIMIT,
  customFieldValues,
  isBuiltinEvidenceField,
} from "../domain/evidenceFields";

/**
 * 把 AI 的修改请求翻译成 Operation。AI 能改任何研究内容，所有修改都记入历史，可以回退。
 * 字段用白名单，是为了保证记录真实：AI 碰不到 ID、时间和来源标记。
 * 多余的字段直接报错，否则 AI 会以为设置成功了。
 */

const EVIDENCE_TEXT = [
  "pageIndex",
  "pageLabel",
  "quote",
  "finding",
  "population",
  "design",
  "outcome",
  "resultValue",
] as const;

const FIELDS = {
  create_node: ["ref", "type", "title", "body", "status", "parent"],
  update_node: ["id", "title", "body", "type", "status"],
  delete_node: ["id"],
  create_edge: ["ref", "source", "target", "relation", "rationale", "reviewStatus"],
  update_edge: ["id", "relation", "rationale", "reviewStatus"],
  delete_edge: ["id"],
  link_paper: ["ref", "node", "library", "itemKey", "relation", "rationale", "reviewStatus"],
  update_paper_link: ["id", "relation", "rationale", "reviewStatus"],
  unlink_paper: ["id"],
  create_evidence: [
    "ref",
    "node",
    "library",
    "itemKey",
    "attachmentKey",
    "annotationKey",
    ...EVIDENCE_TEXT,
    "fields",
    "relation",
    "rationale",
    "reviewStatus",
  ],
  update_evidence: ["id", ...EVIDENCE_TEXT, "fields", "reviewStatus"],
  link_evidence: ["ref", "evidence", "node", "relation", "rationale"],
  update_evidence_link: ["id", "relation", "rationale"],
  unlink_evidence: ["id"],
} as const;

export const CHANGE_TYPES = Object.keys(FIELDS) as (keyof typeof FIELDS)[];
export const CHANGE_FIELDS = [...new Set(Object.values(FIELDS).flat()), "op"];

type Change = Record<string, unknown> & { op: keyof typeof FIELDS };

const invalid = (detail: string) => new ValidationError("error-ai-input", detail);

function checkChange(raw: unknown, index: number): Change {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw invalid(`changes[${index}] must be an object`);
  }
  const change = raw as Change;
  const allowed = FIELDS[change.op] as readonly string[] | undefined;
  if (!Object.hasOwn(FIELDS, String(change.op)) || !allowed) {
    throw invalid(`changes[${index}].op is not supported: ${String(change.op)}`);
  }
  for (const [field, value] of Object.entries(change)) {
    if (field === "op") continue;
    if (!allowed.includes(field)) {
      throw invalid(`changes[${index}] (${change.op}) does not accept the field "${field}"`);
    }
    if (field === "pageIndex") {
      if (!Number.isInteger(value) || (value as number) < 0) {
        throw invalid(`changes[${index}].pageIndex must be a non-negative integer`);
      }
    } else if (field === "fields") {
      const ok =
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        Object.entries(value).every(
          ([key, v]) =>
            (isBuiltinEvidenceField(key) || CUSTOM_FIELD_PATTERN.test(key)) && typeof v === "string",
        );
      if (!ok) {
        throw invalid(
          `changes[${index}].fields must map field IDs from list_evidence_fields to strings`,
        );
      }
    } else if (typeof value !== "string") {
      throw invalid(`changes[${index}].${field} must be a string`);
    }
  }
  return change;
}

/**
 * AI 传来的证据字段：默认字段（population 等）写到原有的列，自己定义的合进 fields（JSON）。
 * 空字符串表示清空。base 是这条证据原有的自定义字段值（更新时合并用）。
 */
function splitFields(
  given: unknown,
  base: Record<string, string> = {},
): { columns: Record<string, string>; fields: string } {
  const columns: Record<string, string> = {};
  const custom = { ...base };
  for (const [key, raw] of Object.entries((given ?? {}) as Record<string, string>)) {
    const value = raw.slice(0, FIELD_VALUE_LIMIT);
    if (isBuiltinEvidenceField(key)) columns[key] = value;
    else if (value) custom[key] = value;
    else delete custom[key];
  }
  return { columns, fields: JSON.stringify(custom) };
}

/** 只取传入的字段：update 时没传的字段不能被覆盖成默认值。 */
function pick(change: Change, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(
    fields.flatMap((field) => (field in change ? [[field, change[field]]] : [])),
  );
}

/** 只改状态不算改内容；内容被 AI 改过，图上要能看出来。 */
const touches = (change: Change, fields: readonly string[]) =>
  fields.some((field) => field in change);

export interface BuiltChanges {
  ops: Operation[];
  /** 本批新建对象的 ref 到真实 ID 的对应，AI 后续要用这些 ID。 */
  refs: Record<string, string>;
}

export async function buildChanges(
  rawChanges: unknown,
  graph: ProjectGraph,
  deps: { adapter: ZoteroAdapter; newId: () => string },
): Promise<BuiltChanges> {
  if (!Array.isArray(rawChanges) || rawChanges.length === 0) {
    throw invalid("changes must be a non-empty array");
  }
  const projectId = graph.project.id;
  const nodes = new Set(graph.nodes.map((node) => node.id));
  const edges = new Set(graph.edges.map((edge) => edge.id));
  const paperLinks = new Set(graph.paperLinks.map((link) => link.id));
  const evidenceLinks = new Set(graph.evidenceLinks.map((link) => link.id));
  const evidence = new Set(graph.evidence.map((row) => row.id));
  const refs: Record<string, string> = {};
  const ops: Operation[] = [];

  const allocate = (change: Change): string => {
    const id = deps.newId();
    const ref = change.ref as string | undefined;
    if (ref !== undefined) {
      if (Object.hasOwn(refs, ref)) throw invalid(`ref "${ref}" is used twice`);
      refs[ref] = id;
    }
    return id;
  };
  const resolve = (value: unknown): string => {
    const text = String(value);
    return Object.hasOwn(refs, text) ? refs[text]! : text;
  };
  const required = (change: Change, field: string): string => {
    const value = change[field];
    if (typeof value !== "string" || !value) {
      throw invalid(`${change.op} requires the field "${field}"`);
    }
    return value;
  };
  const text = (change: Change, field: string) => (change[field] as string | undefined) ?? "";
  /** 撤销按项目进行，所以目标必须属于当前项目。 */
  const existing = (known: Set<string>, id: string, label: string): string => {
    if (!known.has(id)) throw new ValidationError("error-entity-missing", `${label}/${id}`);
    return id;
  };
  const nodeOf = (change: Change, field: string): string =>
    existing(nodes, resolve(required(change, field)), "node");
  const review = (change: Change) =>
    "reviewStatus" in change ? { reviewStatus: change.reviewStatus as never } : {};
  const paperOf = async (change: Change): Promise<PaperKey> => {
    const paper = {
      library: required(change, "library") as LibraryKey,
      itemKey: required(change, "itemKey"),
    };
    if (!isLibraryKey(paper.library)) throw invalid(`"${paper.library}" is not a library`);
    if (!(await deps.adapter.getSnapshot(paper))) {
      throw new ValidationError(
        "error-entity-missing",
        `paper ${paper.library}/${paper.itemKey} is not in Zotero`,
      );
    }
    return paper;
  };

  for (const [index, raw] of rawChanges.entries()) {
    const change = checkChange(raw, index);
    switch (change.op) {
      case "create_node": {
        const type = required(change, "type");
        if (type === "Paper" || type === "EvidenceRecord") {
          throw invalid(`${type} nodes are created by link_paper or create_evidence`);
        }
        const id = allocate(change);
        const parent = change.parent === undefined ? null : nodeOf(change, "parent");
        ops.push({
          kind: "node.create",
          value: {
            id,
            projectId,
            type: type as never,
            title: required(change, "title"),
            body: text(change, "body"),
            ...("status" in change ? { status: change.status as never } : {}),
            provenance: "ai",
          },
        });
        nodes.add(id);
        if (parent) {
          ops.push({
            kind: "edge.create",
            value: {
              projectId,
              sourceId: parent,
              targetId: id,
              type: hierarchyRelation(),
              provenance: "ai",
            },
          });
        }
        break;
      }
      case "update_node":
        ops.push({
          kind: "node.update",
          id: nodeOf(change, "id"),
          patch: {
            ...pick(change, ["title", "body", "type", "status"]),
            ...(touches(change, ["title", "body", "type"]) ? { provenance: "ai" as const } : {}),
          },
        });
        break;
      case "delete_node": {
        const id = nodeOf(change, "id");
        ops.push({ kind: "node.delete", id });
        nodes.delete(id);
        break;
      }
      case "create_edge": {
        const id = allocate(change);
        ops.push({
          kind: "edge.create",
          value: {
            id,
            projectId,
            sourceId: nodeOf(change, "source"),
            targetId: nodeOf(change, "target"),
            type: required(change, "relation") as never,
            rationale: text(change, "rationale"),
            ...review(change),
            provenance: "ai",
          },
        });
        edges.add(id);
        break;
      }
      case "update_edge":
        ops.push({
          kind: "edge.update",
          id: existing(edges, resolve(required(change, "id")), "edge"),
          patch: {
            ...("relation" in change ? { type: change.relation as never } : {}),
            ...pick(change, ["rationale", "reviewStatus"]),
            ...(touches(change, ["relation", "rationale"]) ? { provenance: "ai" as const } : {}),
          },
        });
        break;
      case "delete_edge":
        ops.push({
          kind: "edge.delete",
          id: existing(edges, resolve(required(change, "id")), "edge"),
        });
        break;
      case "link_paper": {
        const paper = await paperOf(change);
        const id = allocate(change);
        ops.push({
          kind: "paperLink.create",
          value: {
            id,
            projectId,
            nodeId: nodeOf(change, "node"),
            ...paper,
            relation: ((change.relation as string | undefined) ?? "cites") as never,
            rationale: text(change, "rationale"),
            ...review(change),
            provenance: "ai",
          },
        });
        paperLinks.add(id);
        break;
      }
      case "update_paper_link":
        ops.push({
          kind: "paperLink.update",
          id: existing(paperLinks, resolve(required(change, "id")), "paperLink"),
          patch: {
            ...pick(change, ["relation", "rationale", "reviewStatus"]),
            ...(touches(change, ["relation", "rationale"]) ? { provenance: "ai" as const } : {}),
          },
        });
        break;
      case "unlink_paper":
        ops.push({
          kind: "paperLink.delete",
          id: existing(paperLinks, resolve(required(change, "id")), "paperLink"),
        });
        break;
      case "create_evidence": {
        const paper = await paperOf(change);
        const nodeId = nodeOf(change, "node");
        const attachmentKey = (change.attachmentKey as string | undefined) ?? null;
        const annotationKey = (change.annotationKey as string | undefined) ?? null;
        const pageIndex = (change.pageIndex as number | undefined) ?? null;
        // 放开权限后这条仍然保留：它防的是引用不存在的来源，不是限制 AI 能做什么。
        if (attachmentKey || annotationKey) {
          const health = await deps.adapter.checkSource({
            paper,
            attachmentKey,
            annotationKey,
            pageIndex,
          });
          if (health.status !== "ok") {
            throw new ValidationError(
              "error-entity-missing",
              `${health.scope} is not usable: ${health.status}`,
            );
          }
        }
        const evidenceId = allocate(change);
        const quote = text(change, "quote");
        const finding = text(change, "finding");
        const summary = (finding || quote).trim();
        ops.push(
          {
            kind: "evidence.create",
            value: {
              id: evidenceId,
              ...paper,
              attachmentKey,
              annotationKey,
              pageIndex,
              pageLabel: (change.pageLabel as string | undefined) ?? null,
              quote,
              finding,
              population: text(change, "population"),
              design: text(change, "design"),
              outcome: text(change, "outcome"),
              resultValue: text(change, "resultValue"),
              ...(() => {
                const { columns, fields } = splitFields(change.fields);
                return { ...columns, fields };
              })(),
              extractedBy: "ai",
              ...review(change),
              ...("reviewStatus" in change ? { reviewer: "AI" } : {}),
            },
          },
          // 和人工创建证据卡一样，证据在图上也有一个节点。
          {
            kind: "node.create",
            value: {
              projectId,
              type: "EvidenceRecord",
              title: summary.length > 60 ? `${summary.slice(0, 60)}…` : summary,
              evidenceId,
              provenance: "ai",
            },
          },
          {
            kind: "evidenceLink.create",
            value: {
              projectId,
              evidenceId,
              nodeId,
              relation: ((change.relation as string | undefined) ?? "supports") as never,
              rationale: text(change, "rationale"),
              provenance: "ai",
            },
          },
        );
        evidence.add(evidenceId);
        break;
      }
      case "update_evidence": {
        const id = existing(evidence, resolve(required(change, "id")), "evidence");
        const row = graph.evidence.find((e) => e.id === id);
        const extra =
          "fields" in change
            ? (() => {
                const { columns, fields } = splitFields(change.fields, row ? customFieldValues(row) : {});
                return { ...columns, fields };
              })()
            : {};
        ops.push({
          kind: "evidence.update",
          id,
          patch: {
            ...pick(change, [...EVIDENCE_TEXT, "reviewStatus"]),
            ...extra,
            ...(touches(change, [...EVIDENCE_TEXT, "fields"]) ? { extractedBy: "ai" as const } : {}),
            ...("reviewStatus" in change ? { reviewer: "AI" } : {}),
          },
        });
        break;
      }
      case "link_evidence": {
        const id = allocate(change);
        ops.push({
          kind: "evidenceLink.create",
          value: {
            id,
            projectId,
            evidenceId: resolve(required(change, "evidence")),
            nodeId: nodeOf(change, "node"),
            relation: ((change.relation as string | undefined) ?? "supports") as never,
            rationale: text(change, "rationale"),
            provenance: "ai",
          },
        });
        evidenceLinks.add(id);
        break;
      }
      case "update_evidence_link":
        ops.push({
          kind: "evidenceLink.update",
          id: existing(evidenceLinks, resolve(required(change, "id")), "evidenceLink"),
          patch: {
            ...pick(change, ["relation", "rationale"]),
            provenance: "ai",
          },
        });
        break;
      case "unlink_evidence":
        ops.push({
          kind: "evidenceLink.delete",
          id: existing(evidenceLinks, resolve(required(change, "id")), "evidenceLink"),
        });
        break;
    }
  }
  return { ops, refs };
}
