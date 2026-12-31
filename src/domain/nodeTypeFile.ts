import { MAX_CUSTOM_TYPES, type CustomTypeDef } from "./nodeTypes";
import { isHexColor, sanitizeSettings, type WorkbenchSettings } from "./settings";
import {
  NODE_TYPES,
  RELATION_TYPES,
  type BuiltinNodeType,
  type BuiltinRelationType,
  type RelationType,
} from "./vocabulary";
import { MAX_CUSTOM_RELATIONS, type CustomRelationDef } from "./relationTypes";

/**
 * 节点类型设置的导出文件，用来和别人分享一套类型。
 * 包含类型名称、颜色、显示设置、自定义类型和证据字段模板，不含研究数据。
 */

export const NODE_TYPES_FORMAT = "researchgraph-node-types";
export const NODE_TYPES_VERSION = 1;

export interface NodeTypesFile {
  format: typeof NODE_TYPES_FORMAT;
  version: number;
  builtin: {
    labels: Partial<Record<BuiltinNodeType, string>>;
    descriptions: Partial<Record<BuiltinNodeType, string>>;
    hidden: BuiltinNodeType[];
    removed: BuiltinNodeType[];
    special?: BuiltinNodeType[];
    colorHidden?: string[];
    colors: Record<BuiltinNodeType, string>;
  };
  /** 根节点类型和层级关系，让别人拿到的是一整套用法。 */
  structure?: { rootType: string; hierarchyRelation: RelationType };
  custom: CustomTypeDef[];
  /** 可分享的证据字段模板。旧文件缺少时保留本机配置。 */
  evidence?: WorkbenchSettings["evidence"];
  specialNodeActions?: WorkbenchSettings["specialNodeActions"];
  /** 关系的名称、说明和颜色。旧文件没有这一项，导入时保留本机的。 */
  relations?: {
    labels: Partial<Record<BuiltinRelationType, string>>;
    descriptions: Partial<Record<BuiltinRelationType, string>>;
    removed?: BuiltinRelationType[];
    colors: Record<BuiltinRelationType, string>;
    /** 自己加的关系。 */
    custom?: CustomRelationDef[];
  };
}

export function exportNodeTypes(settings: WorkbenchSettings): NodeTypesFile {
  return {
    format: NODE_TYPES_FORMAT,
    version: NODE_TYPES_VERSION,
    builtin: {
      labels: settings.nodeTypes.labels,
      descriptions: settings.nodeTypes.descriptions,
      hidden: settings.nodeTypes.hidden,
      removed: settings.nodeTypes.removed,
      special: settings.nodeTypes.special,
      colorHidden: settings.nodeTypes.colorHidden,
      colors: settings.colors.nodeTypes,
    },
    structure: { rootType: settings.rootType, hierarchyRelation: settings.hierarchyRelation },
    custom: settings.nodeTypes.custom,
    evidence: settings.evidence,
    specialNodeActions: settings.specialNodeActions,
    relations: {
      labels: settings.relations.labels,
      descriptions: settings.relations.descriptions,
      removed: settings.relations.removed,
      colors: settings.colors.relations,
      custom: settings.relations.custom,
    },
  };
}

export type NodeTypesImport =
  | {
      ok: true;
      settings: WorkbenchSettings;
      /** 新加的和被文件覆盖的自定义类型数量。 */
      added: number;
      replaced: number;
    }
  | { ok: false; reason: "format" | "version" };

/**
 * 导入别人的一套类型：内置类型的名称和显示按文件来；颜色只覆盖文件里给了的；
 * 自定义类型同一 ID 以文件为准，本机多出来的保留，因为可能还有节点在用。
 * 文件来自别人，所有内容都按设置的规则重新校验。
 */
export function importNodeTypes(
  settings: WorkbenchSettings,
  data: unknown,
): NodeTypesImport {
  const file = (
    typeof data === "object" && data !== null ? data : {}
  ) as Partial<NodeTypesFile>;
  if (file.format !== NODE_TYPES_FORMAT) return { ok: false, reason: "format" };
  if (typeof file.version !== "number" || file.version > NODE_TYPES_VERSION) {
    return { ok: false, reason: "version" };
  }
  const builtin = (
    typeof file.builtin === "object" && file.builtin !== null ? file.builtin : {}
  ) as Partial<NodeTypesFile["builtin"]>;
  const cleaned = sanitizeSettings({
    nodeTypes: {
      labels: builtin.labels,
      descriptions: builtin.descriptions,
      hidden: builtin.hidden,
      removed: builtin.removed,
      special: builtin.special,
      colorHidden: builtin.colorHidden,
      custom: file.custom,
    },
  }).nodeTypes;

  const colors = { ...settings.colors.nodeTypes };
  const fileColors = (
    typeof builtin.colors === "object" && builtin.colors !== null ? builtin.colors : {}
  ) as Record<string, unknown>;
  for (const type of NODE_TYPES) {
    const color = fileColors[type];
    if (isHexColor(color)) colors[type] = color.toLowerCase();
  }

  let added = 0;
  let replaced = 0;
  const custom = [...settings.nodeTypes.custom];
  for (const def of cleaned.custom) {
    const index = custom.findIndex((existing) => existing.id === def.id);
    if (index >= 0) {
      custom[index] = def;
      replaced++;
    } else if (custom.length < MAX_CUSTOM_TYPES) {
      custom.push(def);
      added++;
    }
  }

  // 关系：文件里有这一项时名称和说明以文件为准，颜色只覆盖给了的。
  let relations = settings.relations;
  const relationColors = { ...settings.colors.relations };
  if (typeof file.relations === "object" && file.relations !== null) {
    relations = sanitizeSettings({
      relations: {
        labels: file.relations.labels,
        descriptions: file.relations.descriptions,
        removed: file.relations.removed,
        custom: file.relations.custom,
      },
    }).relations;
    // 自己加的关系同一 ID 以文件为准，本机多出来的保留，因为可能还有连线在用。
    const merged = [...settings.relations.custom];
    for (const def of relations.custom) {
      const index = merged.findIndex((existing) => existing.id === def.id);
      if (index >= 0) merged[index] = def;
      else if (merged.length < MAX_CUSTOM_RELATIONS) merged.push(def);
    }
    relations = { ...relations, custom: merged };
    const given = (
      typeof file.relations.colors === "object" && file.relations.colors !== null
        ? file.relations.colors
        : {}
    ) as Record<string, unknown>;
    for (const relation of RELATION_TYPES) {
      const color = given[relation];
      if (isHexColor(color)) relationColors[relation] = color.toLowerCase();
    }
  }

  return {
    ok: true,
    added,
    replaced,
    settings: {
      ...settings,
      colors: { ...settings.colors, nodeTypes: colors, relations: relationColors },
      nodeTypes: { ...cleaned, custom },
      relations,
      // 结构配置：旧文件没有时保留本机的。
      ...(file.structure ? (({ rootType, hierarchyRelation }) => ({ rootType, hierarchyRelation }))(sanitizeSettings({ ...file.structure })) : {}),
      specialNodeActions: file.specialNodeActions ? sanitizeSettings({specialNodeActions:file.specialNodeActions}).specialNodeActions : settings.specialNodeActions,
      evidence:
        typeof file.evidence === "object" &&
        file.evidence !== null &&
        !Array.isArray(file.evidence)
          ? sanitizeSettings({ evidence: file.evidence }).evidence
          : settings.evidence,
    },
  };
}
