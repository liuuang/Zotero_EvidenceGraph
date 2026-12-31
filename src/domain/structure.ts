import type { WorkbenchSettings } from "./settings";
import { featureOn } from "./features";
import type { RelationType } from "./vocabulary";

/**
 * 图的基础结构配置：哪种关系表示上下级。
 * 排版、目录、子孙计算在很深的纯函数里用到它，逐层传参太散，所以集中放在这里，
 * 由界面和 AI 宿主在读到设置后调用 configureStructure。
 * “根节点与层级”插件关闭时固定为“包含”。
 */
let hierarchy: RelationType = "contains";

export function hierarchyRelation(): RelationType {
  return hierarchy;
}

export function configureStructure(settings: WorkbenchSettings): void {
  hierarchy = featureOn(settings, "structure") ? settings.hierarchyRelation : "contains";
}
