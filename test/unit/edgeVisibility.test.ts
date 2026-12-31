import {expect,it} from "vitest";
import {sanitizeSettings} from "../../src/domain/settings";
import {exportPluginSettings,importPluginSettings} from "../../src/domain/pluginSettingsFile";
it("migrates the former hierarchy visibility once and preserves independent selections",()=>{
 const old=sanitizeSettings({hierarchyRelation:"supports",canvas:{showHierarchyEdges:false}});
 expect(old.canvas.hiddenRelations).toEqual(["supports"]);
 expect(old.canvas.hideSelectedRelations).toBe(true);
 const next=sanitizeSettings({...old,hierarchyRelation:"contains",canvas:{...old.canvas,hiddenRelations:["supports","contradicts"],hideSelectedRelations:false}});
 expect(next.canvas.hiddenRelations).toEqual(["supports","contradicts"]);
 expect(next.canvas.hideSelectedRelations).toBe(false);
 const result=importPluginSettings(next,exportPluginSettings(sanitizeSettings({})));
 expect(result.canvas).toEqual(next.canvas);
});
it("keeps an empty selection and removes invalid or duplicate entries",()=>{
 expect(sanitizeSettings({canvas:{hiddenRelations:[]}}).canvas.hiddenRelations).toEqual([]);
 expect(sanitizeSettings({canvas:{hiddenRelations:["supports",null,"supports"]}}).canvas.hiddenRelations).toEqual(["supports"]);
});
