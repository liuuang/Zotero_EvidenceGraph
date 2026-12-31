import type { WorkbenchSettings } from "./settings";
import { pluginRelations } from "./plugins";
import { applyOrder } from "./order";
import { featureOn } from "./features";
import {
  RELATION_TYPES,
  isBuiltinRelationType,
  type BuiltinRelationType,
  type CustomRelationType,
  type RelationType,
} from "./vocabulary";

/**
 * 关系的显示名称、颜色和说明。内置 9 种可以改名、改颜色、改说明、删除；
 * 用户还可以自己加关系（ID 形如 "custom:xxxx"），插件也可以带关系进来。说明会提供给 AI。
 */

/** 用户自己加的关系。 */
export interface CustomRelationDef {
  id: CustomRelationType;
  label: string;
  color: string;
  description: string;
}

export const MAX_CUSTOM_RELATIONS = 30;
export const DEFAULT_RELATION_COLOR = "#6b7a8f";
const UNKNOWN_COLOR = "#7a7a72";

/** 给 AI 看的默认说明。界面里的说明来自语言文件，内容一致。方向一律是“起点 → 终点”。 */
export const DEFAULT_RELATION_DESCRIPTIONS: Record<BuiltinRelationType, string> = {
  contains:
    "Hierarchy: the target is part of the source, such as a sub-question. Auto layout ranks nodes by this relation only.",
  supports: "The source gives evidence or a reason for the target.",
  contradicts: "The source argues against the target.",
  qualifies: "The source is a condition or premise of the target: without it the target fails or does not apply. Use this for limits and for assumptions.",
  informs: "The source is related and useful to the target, but is not direct support.",
  derived_from: "The source was developed from the target.",
  derives: "The source gives rise to the target: a further idea, question, method or conclusion developed from it.",
  depends_on: "The source assumes or needs the target.",
  addresses: "The source responds to the target question or problem.",
  cites: "The node only cites the paper; it says nothing about support.",
};

/** 自定义关系的定义：先找用户自己加的，再找插件带来的（插件关掉了也能找到，用来显示已有连线）。 */
export function customRelationDef(
  settings: WorkbenchSettings,
  relation: string,
): CustomRelationDef | undefined {
  return (
    settings.relations.custom.find((def) => def.id === relation) ??
    pluginRelations(settings, true).find((def) => def.id === relation)
  );
}

export function relationLabel(
  settings: WorkbenchSettings,
  relation: RelationType,
  defaultLabel: (relation: BuiltinRelationType) => string,
): string {
  if (isBuiltinRelationType(relation))
    return settings.relations.labels[relation] || defaultLabel(relation);
  return customRelationDef(settings, relation)?.label || relation;
}

export function relationDescription(
  settings: WorkbenchSettings,
  relation: RelationType,
  defaultDescription: (relation: BuiltinRelationType) => string,
): string {
  if (isBuiltinRelationType(relation))
    return settings.relations.descriptions[relation] || defaultDescription(relation);
  return customRelationDef(settings, relation)?.description ?? "";
}

export function relationColor(settings: WorkbenchSettings, relation: string): string {
  if (isBuiltinRelationType(relation)) return settings.colors.relations[relation];
  return customRelationDef(settings, relation)?.color ?? UNKNOWN_COLOR;
}

/** 关系列表里的全部关系：没删除的内置关系、用户加的、启用中插件带来的。 */
export function listedRelations(settings: WorkbenchSettings): RelationType[] {
  const removed = settings.relations.removed;
  return applyOrder(
    [
      // “引用”是文献关联的关系，文献插件关掉时不列出。
      // 已停用的关系只保留旧数据兼容，不再出现在新建和设置选项中。
      ...RELATION_TYPES.filter(
        (r) => !["depends_on", "derived_from", "addresses", "informs"].includes(r) && !removed.includes(r) && (r !== "cites" || featureOn(settings, "paper")),
      ),
      ...settings.relations.custom.map((d) => d.id),
      ...pluginRelations(settings, false).map((d) => d.id),
    ] as RelationType[],
    settings.order.relations,
  );
}

/** 这个关系现在能不能用来新建连线。 */
export const relationAvailable = (settings: WorkbenchSettings, relation: RelationType) =>
  listedRelations(settings).includes(relation);

/** 被删除的默认关系，可以恢复。自定义关系删除后会直接移除定义。 */
export const removedRelations = (
  settings: WorkbenchSettings,
): BuiltinRelationType[] => settings.relations.removed.filter(isBuiltinRelationType);
