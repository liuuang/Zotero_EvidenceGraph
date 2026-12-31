/**
 * PRD 第 4、8 节规定的受控词汇。
 * 这是全项目的唯一定义：数据库校验、JSON 导入和 AI 输出校验都从这里取值。
 */

/**
 * 默认提供的节点类型，按探究过程排列：问题、想法、行动。概念和依据仅保留旧数据兼容。
 * 想法承担灵感、假设、主张、结论和决策；行动承担方法、任务和结果。
 * 文献和证据由插件自己创建，其余可以手动新建，也都可以在设置里改名、隐藏或删除。
 * 推理链主要靠关系表达；结论用“想法 + 已确认”，局限和反驳用“想法 + 反驳/限定关系”。
 */
export const NODE_TYPES = [
  "Question",
  "Idea",
  "Method",
  "Concept",
  "Warrant",
  "EvidenceRecord",
  "Paper",
] as const;
export type BuiltinNodeType = (typeof NODE_TYPES)[number];

/**
 * 用户自己加的类型，ID 形如 "custom:k3f9a2"。名称和颜色在设置里，节点只存 ID，
 * 所以改名不影响已有节点。ID 只用小写字母和数字，可以安全地放进 CSS 类名和 JSON。
 */
export type CustomNodeType = `custom:${string}`;
export type NodeType = BuiltinNodeType | CustomNodeType;

export const CUSTOM_TYPE_PATTERN = /^custom:[a-z0-9]{4,24}$/;
export const isCustomNodeType = (value: unknown): value is CustomNodeType =>
  typeof value === "string" && CUSTOM_TYPE_PATTERN.test(value);
export const isBuiltinNodeType = (value: unknown): value is BuiltinNodeType =>
  includes(NODE_TYPES, value);
/** 插件自己创建、不能手动新建或改成的类型。 */
export const SOURCE_NODE_TYPES: readonly BuiltinNodeType[] = ["Paper", "EvidenceRecord"];
/** 来源能力与特殊展示分类分开；界面、连接和层级校验共享此判定。 */
export const isSourceNodeType = (type: unknown): boolean => SOURCE_NODE_TYPES.some((source) => source === type);


export const RELATION_TYPES = [
  "contains",
  "supports",
  "contradicts",
  "qualifies",
  "informs",
  "derived_from",
  "derives",
  "depends_on",
  "addresses",
  "cites",
] as const;
export type BuiltinRelationType = (typeof RELATION_TYPES)[number];
/** 用户或插件加的关系，ID 格式与自定义节点类型相同："custom:xxxx"。 */
export type CustomRelationType = `custom:${string}`;
export type RelationType = BuiltinRelationType | CustomRelationType;
export const isBuiltinRelationType = (value: unknown): value is BuiltinRelationType =>
  includes(RELATION_TYPES, value);
export const isCustomRelationType = (value: unknown): value is CustomRelationType =>
  typeof value === "string" && CUSTOM_TYPE_PATTERN.test(value);

/** 工作流程状态，不代表证据质量分级。 */
export const REVIEW_STATUSES = [
  "suggested",
  "source_checked",
  "appraised",
  "disputed",
  "broken_source",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** 内容来源类别：AI 建议、文献原文、研究者判断必须始终可区分。 */
export const PROVENANCES = ["ai", "source", "human"] as const;
export type Provenance = (typeof PROVENANCES)[number];

function includes<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** 内置类型或格式正确的自定义类型。自定义类型在别的电脑上可能没有定义，显示时用 ID 代替名称。 */
export const isNodeType = (value: unknown): value is NodeType =>
  includes(NODE_TYPES, value) || isCustomNodeType(value);
/** 内置关系或格式正确的自定义关系。自定义关系在别的电脑上可能没有定义，显示时用 ID 代替名称。 */
export const isRelationType = (value: unknown): value is RelationType =>
  includes(RELATION_TYPES, value) || isCustomRelationType(value);
export const isReviewStatus = (value: unknown): value is ReviewStatus =>
  includes(REVIEW_STATUSES, value);
export const isProvenance = (value: unknown): value is Provenance =>
  includes(PROVENANCES, value);
