import type { WorkbenchSettings } from "./settings";
export const SPECIAL_ACTIONS = {
  Paper: ["locateAll", "linkSelected", "unlink", "review"],
  EvidenceRecord: ["locatePaper", "review", "fields"],
  custom: ["focusNode", "relationSummary"],
} as const;
export type SpecialAction = typeof SPECIAL_ACTIONS[keyof typeof SPECIAL_ACTIONS][number];
export function actionsFor(type:string):readonly SpecialAction[] { return type==="Paper" ? SPECIAL_ACTIONS.Paper : type==="EvidenceRecord" ? SPECIAL_ACTIONS.EvidenceRecord : SPECIAL_ACTIONS.custom; }
export function actionVisible(settings:WorkbenchSettings,type:string,action:SpecialAction):boolean { return !(settings.specialNodeActions[type]??[]).includes(action); }
