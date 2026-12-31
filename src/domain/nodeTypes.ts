import type { WorkbenchSettings } from "./settings";
import { featureKeyOfType, featureOn } from "./features";
import { pluginNodeTypes } from "./plugins";
import { applyOrder } from "./order";
import {
  NODE_TYPES,
  SOURCE_NODE_TYPES,
  isBuiltinNodeType,
  isCustomNodeType,
  type BuiltinNodeType,
  type CustomNodeType,
  type NodeType,
} from "./vocabulary";

/** 用户自己加的节点类型。说明会提供给 AI，帮它判断什么时候用这个类型。 */
export interface CustomTypeDef {
  id: CustomNodeType;
  label: string;
  color: string;
  description: string;
  /** 特殊类型在节点详情中拥有独立的关联分块。 */
  special?: boolean;
}

export const TYPE_LABEL_LIMIT = 30;
export const TYPE_DESCRIPTION_LIMIT = 200;
export const MAX_CUSTOM_TYPES = 30;
export const DEFAULT_CUSTOM_COLOR = "#6b7a8f";
const UNKNOWN_COLOR = "#7a7a72";

/** 内置类型里可以手动新建的。 */
const RETIRED_TYPES: readonly BuiltinNodeType[] = ["Concept", "Warrant"];
export const CREATABLE_BUILTIN_TYPES: readonly BuiltinNodeType[] = NODE_TYPES.filter(
  (type) => !SOURCE_NODE_TYPES.includes(type) && !RETIRED_TYPES.includes(type),
);

export const customDef = (
  settings: WorkbenchSettings,
  type: string,
): CustomTypeDef | undefined =>
  settings.nodeTypes.custom.find((def) => def.id === type) ??
  pluginNodeTypes(settings, true).find((def) => def.id === type);

/**
 * 显示用的名称。内置类型可以在设置里改名，没改时用界面语言的默认名称；
 * 自定义类型在这台电脑上没有定义时（比如从别人那里导入），显示它的 ID。
 */
export function typeLabel(
  settings: WorkbenchSettings,
  type: string,
  defaultLabel: (type: BuiltinNodeType) => string,
): string {
  if (isBuiltinNodeType(type))
    return settings.nodeTypes.labels[type] || defaultLabel(type);
  return customDef(settings, type)?.label || type;
}

export function typeColor(settings: WorkbenchSettings, type: string): string {
  if (isBuiltinNodeType(type)) return settings.colors.nodeTypes[type];
  return customDef(settings, type)?.color ?? UNKNOWN_COLOR;
}

/** 新建菜单里出现的类型：没有被隐藏或删除的默认类型，加上用户自己加的类型。 */
export function creatableTypes(settings: WorkbenchSettings): NodeType[] {
  const { hidden, removed, custom } = settings.nodeTypes;
  return applyOrder(
    [
      ...CREATABLE_BUILTIN_TYPES.filter(
        (type) => !hidden.includes(type) && !removed.includes(type),
      ),
      ...custom.map((def) => def.id),
      ...pluginNodeTypes(settings, false).map((def) => def.id),
    ] as NodeType[],
    settings.order.nodeTypes,
  );
}

/** 类型列表里的全部类型：没删除的默认类型在前，用户加的在后。 */
/** 根节点类型：用设置里的；被删除、隐藏时退回第一个可建类型。 */
export function rootNodeType(settings: WorkbenchSettings): NodeType {
  const creatable = creatableTypes(settings);
  return creatable.includes(settings.rootType as NodeType) ? (settings.rootType as NodeType) : (creatable[0] ?? "Question");
}

/** 类型列表里的类型。所属插件关掉的（文献、证据）不列出，重新启用后回来。 */
export function listedTypes(settings: WorkbenchSettings): NodeType[] {
  return applyOrder(
    [
      ...NODE_TYPES.filter(
        (type) => !RETIRED_TYPES.includes(type) && !settings.nodeTypes.removed.includes(type) && sourceTypeEnabled(settings, type),
      ),
      ...settings.nodeTypes.custom.map((def) => def.id),
      ...pluginNodeTypes(settings, false).map((def) => def.id),
    ] as NodeType[],
    settings.order.nodeTypes,
  );
}

/** 给 AI 看的默认说明。界面里的说明来自语言文件，内容一致。 */
export const DEFAULT_TYPE_DESCRIPTIONS: Record<BuiltinNodeType, string> = {
  Question:
    "What the research wants to answer, or a new question that comes up along the way.",
  Idea:
    "Your judgment about the research question: a hunch, hypothesis, claim, conclusion or decision.",
  Method:
    "What you do or plan to do: a study design, analysis approach, task or action.",
  Concept: "A concept, definition or term used in the research.",
  Warrant:
    "The reason an idea holds, and why the evidence supports it; papers and evidence are its material.",
  EvidenceRecord: "One piece of evidence quoted from a paper, created by the plugin.",
  Paper: "A paper in Zotero, created by the plugin.",
};

export function typeDescription(
  settings: WorkbenchSettings,
  type: string,
  defaultDescription: (type: BuiltinNodeType) => string,
): string {
  if (isBuiltinNodeType(type)) {
    return settings.nodeTypes.descriptions[type] || defaultDescription(type);
  }
  return customDef(settings, type)?.description ?? "";
}

/** 新的自定义类型 ID。只用小写字母和数字，避开已有的。 */
export function newCustomTypeId(
  existing: readonly string[],
  random: () => number = Math.random,
): CustomNodeType {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    let suffix = "";
    for (let i = 0; i < 8; i++)
      suffix += alphabet[Math.floor(random() * alphabet.length)];
    const id = `custom:${suffix}` as CustomNodeType;
    if (!existing.includes(id)) return id;
  }
}

/** 导出项目时附带用到的自定义类型，别的电脑导入后名称和颜色还在。 */
export function usedCustomTypes(
  settings: WorkbenchSettings,
  types: Iterable<string>,
): CustomTypeDef[] {
  const used = new Set([...types].filter(isCustomNodeType));
  return settings.nodeTypes.custom.filter((def) => used.has(def.id));
}

/** 导入时补上本机没有的定义；本机已有同一 ID 时保留本机的名称和颜色。 */
export function mergeCustomTypes(
  local: readonly CustomTypeDef[],
  incoming: readonly CustomTypeDef[],
): CustomTypeDef[] {
  const merged = [...local];
  for (const def of incoming) {
    if (merged.length >= 200) break;
    if (merged.length >= MAX_CUSTOM_TYPES) continue;
    if (!merged.some((existing) => existing.id === def.id)) merged.push(def);
  }
  return merged;
}

/** 特殊类型的统一分类，设置与关联详情共享；不依赖是否开启详细设置入口。 */
export function specialNodeTypes(settings: WorkbenchSettings): NodeType[] {
  return [
    ...SOURCE_NODE_TYPES,
    ...settings.nodeTypes.special.filter((type) => !settings.nodeTypes.removed.includes(type)),
    ...settings.nodeTypes.custom.filter((type) => type.special).map((type) => type.id),
    ...pluginNodeTypes(settings, false).filter((type) => type.special).map((type) => type.id),
  ];
}

export function sourceTypeEnabled(settings: WorkbenchSettings, type: string): boolean {
  return featureOn(settings, featureKeyOfType(type));
}
