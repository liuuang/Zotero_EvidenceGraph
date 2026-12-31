import type { Evidence } from "./model";

/**
 * 证据内容的形式由用户决定：
 * - 纯文本：只有一段“发现”，写成什么样都行。
 * - 字段：一组用户定义的字段，比如“研究对象”“研究设计”“证据等级（等级 1/等级 2…）”。
 * 默认给出研究对象、设计、结局、数值四个字段，它们存在证据表原有的列里；
 * 用户加的字段存在 evidence.fields（JSON）里。字段删掉后已有的值保留，加回来还在。
 */

export type EvidenceMode = "text" | "fields";
export type EvidenceFieldKind = "text" | "choice";

export interface EvidenceFieldDef {
  /** 默认字段用列名；自己加的形如 "f:k3f9a2"。 */
  id: string;
  /** 空字符串表示用界面语言的默认名称（只有默认字段会这样）。 */
  label: string;
  kind: EvidenceFieldKind;
  /** 选项（kind 为 choice 时）：比如 ["等级 1", "等级 2", "等级 3"]。 */
  options: string[];
  /** 给 AI 和用户看的填写说明。 */
  description: string;
}

export const BUILTIN_EVIDENCE_FIELDS = ["population", "design", "outcome", "resultValue"] as const;
export type BuiltinEvidenceField = (typeof BUILTIN_EVIDENCE_FIELDS)[number];
export const isBuiltinEvidenceField = (id: string): id is BuiltinEvidenceField =>
  (BUILTIN_EVIDENCE_FIELDS as readonly string[]).includes(id);

export const CUSTOM_FIELD_PATTERN = /^f:[a-z0-9]{4,24}$/;
export const MAX_EVIDENCE_FIELDS = 30;
export const MAX_FIELD_OPTIONS = 30;
export const FIELD_LABEL_LIMIT = 30;
export const FIELD_VALUE_LIMIT = 2000;

export const DEFAULT_EVIDENCE_FIELDS: EvidenceFieldDef[] = BUILTIN_EVIDENCE_FIELDS.map((id) => ({
  id,
  label: "",
  kind: "text",
  options: [],
  description: "",
}));

/** 证据上自定义字段的值。存的是 JSON，读坏了就当没有，不让一条坏数据挡住整个面板。 */
export function customFieldValues(evidence: Pick<Evidence, "fields">): Record<string, string> {
  try {
    const parsed = JSON.parse(evidence.fields || "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (CUSTOM_FIELD_PATTERN.test(key) && typeof value === "string") values[key] = value;
    }
    return values;
  } catch {
    return {};
  }
}

/** 某个字段在这条证据上的值。 */
export function fieldValue(evidence: Evidence, id: string): string {
  if (isBuiltinEvidenceField(id)) return evidence[id] ?? "";
  return customFieldValues(evidence)[id] ?? "";
}

/** 改一个字段要写回证据的哪些列：默认字段写原有的列，自己加的合并进 fields。 */
export function fieldPatch(
  evidence: Evidence,
  id: string,
  value: string,
): Partial<Evidence> {
  const clean = value.slice(0, FIELD_VALUE_LIMIT);
  if (isBuiltinEvidenceField(id)) return { [id]: clean };
  const values = customFieldValues(evidence);
  if (clean) values[id] = clean;
  else delete values[id];
  return { fields: JSON.stringify(values) };
}

/** 新的自定义字段 ID，只用小写字母和数字，避开已有的。 */
export function newFieldId(existing: readonly string[], random: () => number = Math.random): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    let suffix = "";
    for (let i = 0; i < 8; i++) suffix += alphabet[Math.floor(random() * alphabet.length)];
    const id = `f:${suffix}`;
    if (!existing.includes(id)) return id;
  }
}
