import { beforeEach, describe, expect, it } from "vitest";
import { createLayerOps, deleteLayerOps, isGloballyPierced, isPierced, layersFor, pierceOps, projectLayer, removeFromLayerOps, shareNodesOps, unpierceOps } from "../../src/domain/layers";
import { addFolder, directoryRows, normalizeDirectory, parseDirectory, reparentDirectory } from "../../src/domain/directory";
import { reparentOps } from "../../src/domain/hierarchy";
import { validateExport } from "../../src/domain/exchange";
import { actionVisible } from "../../src/domain/specialActions";
import { sanitizeSettings } from "../../src/domain/settings";
import { exportNodeTypes, importNodeTypes } from "../../src/domain/nodeTypeFile";
import { createEnv, seedProject, type Env } from "./_helpers";

describe("Independent layers",()=>{
  let env:Env;
  const graph=async()=> (await env.repository.getGraph("p1"))!;
  const apply=(ops:Parameters<Env["mutation"]["apply"]>[0],layerId?:string)=>env.mutation.apply(ops,{projectId:"p1",layerId});
  beforeEach(async()=>{
    env=await createEnv();await seedProject(env);
    await apply([{kind:"node.create",value:{id:"c",projectId:"p1",type:"Idea",title:"Idea"}},{kind:"edge.create",value:{id:"e",projectId:"p1",sourceId:"q",targetId:"c",type:"contains"}}]);
  });
  it("legacy projects have one default layer; a new independent layer starts empty",async()=>{
    expect(projectLayer(await graph()).nodes).toHaveLength(2);
    await apply(createLayerOps(await graph(),"b","Second"));
    expect(projectLayer(await graph(),"b").nodes).toEqual([]);
    expect(projectLayer(await graph()).edges).toHaveLength(1);
  });
  it("shared identity synchronizes content, without sharing relationships or positions",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    await apply(shareNodesOps(await graph(),["q","c"],"b"));
    await env.repository.setLayout("p1",[{nodeId:"q",x:90,y:80}]);
    await env.repository.setLayout("p1",[{nodeId:"q",x:800,y:700}],"b");
    await apply([{kind:"node.update",id:"q",patch:{title:"Shared title"}}],"b");
    const g=await graph(),a=projectLayer(g),b=projectLayer(g,"b");
    expect(a.nodes.find(n=>n.id==="q")?.title).toBe(b.nodes.find(n=>n.id==="q")?.title);
    expect(a.layout.find(p=>p.nodeId==="q")?.x).toBe(90);
    expect(b.layout.find(p=>p.nodeId==="q")?.x).toBe(800);
    expect(b.edges).toEqual([]);
    expect(a.edges).toHaveLength(1);
  });
  it("pierce puts a node in every layer; unpierce keeps only the chosen layer",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));await apply(createLayerOps(await graph(),"x","Third"));
    await apply(pierceOps(await graph(),["c"]));
    for(const l of layersFor(await graph()).layers) expect(l.nodeIds).toContain("c");
    expect(isPierced(await graph(),"c")).toBe(true);
    await apply(unpierceOps(await graph(),["c"],"b"));
    expect(layersFor(await graph()).layers.filter(l=>l.nodeIds.includes("c")).map(l=>l.id)).toEqual(["b"]);
    expect(projectLayer(await graph()).edges).toEqual([]);
    expect((await graph()).nodes.some(n=>n.id==="c")).toBe(true);
  });
  it("单图层也记录全局穿透，支持撤销重做，新图层自动继承",async()=>{
    await apply(pierceOps(await graph(),["q"]));
    expect(isGloballyPierced(await graph(),"q")).toBe(true);
    expect(isPierced(await graph(),"q")).toBe(true);
    await env.mutation.undo("p1");
    expect(isGloballyPierced(await graph(),"q")).toBe(false);
    await env.mutation.redo("p1");
    await apply(createLayerOps(await graph(),"new","新图层"));
    expect(projectLayer(await graph(),"new").nodes.map(n=>n.id)).toEqual(["q"]);
  });
  it("指定穿透即使覆盖所有已有图层，也不变成全局穿透",async()=>{
    await apply(createLayerOps(await graph(),"b","目标图层"));
    await apply(shareNodesOps(await graph(),["q"],"b"));
    expect(isPierced(await graph(),"q")).toBe(true);
    expect(isGloballyPierced(await graph(),"q")).toBe(false);
    await apply(createLayerOps(await graph(),"later","之后新建"));
    expect(projectLayer(await graph(),"later").nodes).toEqual([]);
  });
  it("取消全局穿透后不再进入新图层",async()=>{
    await apply(pierceOps(await graph(),["q"]));
    await apply(unpierceOps(await graph(),["q"],"default"));
    await apply(createLayerOps(await graph(),"later","之后新建"));
    expect(isGloballyPierced(await graph(),"q")).toBe(false);
    expect(projectLayer(await graph(),"later").nodes).toEqual([]);
  });
  it("全局标记随导入和复制保留，复制时映射节点 ID",async()=>{
    await apply(pierceOps(await graph(),["q"]));
    const exported=await env.backup.exportProject("p1");
    const empty=await createEnv();await empty.backup.importProject(JSON.parse(JSON.stringify(exported)));
    expect(isGloballyPierced((await empty.repository.getGraph("p1"))!,"q")).toBe(true);
    const copy=await env.backup.duplicateProject("p1","副本");
    const copied=(await env.repository.getGraph(copy.projectId))!;
    const ids=layersFor(copied).globalNodeIds!;
    expect(ids).toHaveLength(1);expect(ids[0]).not.toBe("q");
    expect(copied.nodes.some(n=>n.id===ids[0])).toBe(true);
  });
  it("从右侧取消一层显示后保留其他层，清除全局标记并支持撤销",async()=>{
    await apply(createLayerOps(await graph(),"b","第二层"));
    await apply(createLayerOps(await graph(),"c-layer","第三层"));
    await apply(pierceOps(await graph(),["q"]));
    await apply(removeFromLayerOps(await graph(),["q"],"b"));
    expect(isGloballyPierced(await graph(),"q")).toBe(false);
    expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).not.toContain("q");
    expect(projectLayer(await graph(),"c-layer").nodes.map(n=>n.id)).toContain("q");
    expect(projectLayer(await graph()).nodes.map(n=>n.id)).toContain("q");
    await env.mutation.undo("p1");
    expect(isGloballyPierced(await graph(),"q")).toBe(true);
    expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).toContain("q");
  });
  it("allows the same relation separately in two layers and rejects duplicates within one",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    await apply(shareNodesOps(await graph(),["q","c"],"b"));
    const op={kind:"edge.create" as const,value:{id:"eb",projectId:"p1",sourceId:"q",targetId:"c",type:"contains" as const}};
    await apply([op],"b");
    await expect(apply([{...op,value:{...op.value,id:"dup"}}],"b")).rejects.toThrow();
    expect(projectLayer(await graph(),"b").edges.map(e=>e.id)).toEqual(["eb"]);
    await apply([{kind:"edge.delete",id:"eb"}],"b");
    expect(projectLayer(await graph()).edges.map(e=>e.id)).toEqual(["e"]);
  });
  it("scoped creation and membership undo together, preserving returned operation IDs",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    const result=await apply([{kind:"node.create",value:{id:"n",projectId:"p1",type:"Idea",title:"New"}}],"b");
    expect(result.ids).toEqual(["n"]);
    expect(projectLayer(await graph()).nodes.map(n=>n.id)).not.toContain("n");
    expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).toEqual(["n"]);
    await env.mutation.undo("p1");expect(projectLayer(await graph(),"b").nodes).toEqual([]);
    await env.mutation.redo("p1");expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).toEqual(["n"]);
  });
  it("rejects links whose endpoints are outside the target layer atomically",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    await expect(apply([{kind:"node.create",value:{id:"n",projectId:"p1",type:"Idea",title:"New"}},{kind:"edge.create",value:{projectId:"p1",sourceId:"n",targetId:"q",type:"supports"}}],"b")).rejects.toThrow();
    expect((await graph()).nodes.some(n=>n.id==="n")).toBe(false);
  });
  it("filters are projections only, retaining the original graph and relationships",async()=>{
    const g=await graph(),snapshot=JSON.stringify(g);
    expect(projectLayer(g,"default",["Idea"]).nodes.map(n=>n.id)).toEqual(["q"]);
    expect(projectLayer(g,"default",["Idea"]).edges).toEqual([]);
    expect(projectLayer(g,"default").nodes.length).toBe(2);
    expect(JSON.stringify(g)).toBe(snapshot);
  });
  it("removing a shared member changes only this layer and is undoable",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    const live=await graph();
    expect(()=>removeFromLayerOps(live,["q"],"default")).toThrow();
    await apply(shareNodesOps(live,["q"],"b"));
    await apply(removeFromLayerOps(await graph(),["q"],"default"));
    expect(projectLayer(await graph()).nodes.map(n=>n.id)).toEqual(["c"]);
    expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).toEqual(["q"]);
    await env.mutation.undo("p1");expect(projectLayer(await graph()).edges).toHaveLength(1);
  });
  it("deleting a layer moves its content to default and undo restores ownership",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    await apply([{kind:"node.create",value:{id:"n",projectId:"p1",type:"Idea",title:"New"}}],"b");
    await apply(deleteLayerOps(await graph(),"b"));
    expect(layersFor(await graph()).layers).toHaveLength(1);
    expect(projectLayer(await graph()).nodes.some(n=>n.id==="n")).toBe(true);
    await env.mutation.undo("p1");expect(projectLayer(await graph(),"b").nodes.map(n=>n.id)).toEqual(["n"]);
  });
  it("有其他图层时默认层可删除，内容保留且可撤销",async()=>{
    await apply(createLayerOps(await graph(),"b","保留层"));
    await apply(deleteLayerOps(await graph(),"default"));
    expect(layersFor(await graph()).layers.map(l=>l.id)).toEqual(["b"]);
    expect(projectLayer(await graph()).nodes.map(n=>n.id).sort()).toEqual(["c","q"]);
    expect(projectLayer(await graph()).edges.map(e=>e.id)).toEqual(["e"]);
    const remaining=await graph();expect(()=>deleteLayerOps(remaining,"b")).toThrow();
    await env.mutation.undo("p1");
    expect(layersFor(await graph()).layers.map(l=>l.id)).toEqual(["default","b"]);
  });
  it("删除默认层后未指定图层的新增、布局、导入复制仍可用",async()=>{
    await apply(createLayerOps(await graph(),"b","保留层"));
    await apply(deleteLayerOps(await graph(),"default"));
    await apply([{kind:"node.create",value:{id:"later",projectId:"p1",type:"Idea",title:"新节点"}}]);
    await env.repository.setLayout("p1",[{nodeId:"later",x:32,y:64}]);
    expect(projectLayer(await graph()).layout.find(p=>p.nodeId==="later")).toMatchObject({x:32,y:64});
    const exported=await env.backup.exportProject("p1");expect(validateExport(exported)).toEqual([]);
    const empty=await createEnv();await empty.backup.importProject(JSON.parse(JSON.stringify(exported)));
    expect(layersFor((await empty.repository.getGraph("p1"))!).layers.map(l=>l.id)).toEqual(["b"]);
  });
  it("最后一层不能删除，与其是否名为默认无关",async()=>{
    const remaining=await graph();expect(()=>deleteLayerOps(remaining,"default")).toThrow();
  });
  it("export/import and copies preserve memberships and independent positions",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));
    await apply(shareNodesOps(await graph(),["q"],"b"));
    await env.repository.setLayout("p1",[{nodeId:"q",x:800,y:700}],"b");
    const exported=await env.backup.exportProject("p1");expect(validateExport(exported)).toEqual([]);
    const empty=await createEnv();await empty.backup.importProject(JSON.parse(JSON.stringify(exported)));
    expect(projectLayer((await empty.repository.getGraph("p1"))!,"b").layout[0]?.x).toBe(800);
    const copy=await env.backup.duplicateProject("p1","Copy"),g=(await env.repository.getGraph(copy.projectId))!;
    expect(projectLayer(g,"b").nodes).toHaveLength(1);
    expect(projectLayer(g,"b").nodes[0]?.id).not.toBe("q");
    expect(projectLayer(g,"b").layout[0]?.x).toBe(800);
  });
  it("versions restore memberships and each saved layer position",async()=>{
    await apply(createLayerOps(await graph(),"b","Second"));await apply(shareNodesOps(await graph(),["q"],"b"));
    await env.repository.setLayout("p1",[{nodeId:"q",x:12,y:34}],"b");
    const version=await env.versions.commit("p1",{message:"Layers",author:"human"});
    await apply([{kind:"node.update",id:"q",patch:{title:"Changed"}}]);
    await env.repository.setLayout("p1",[{nodeId:"q",x:900,y:900}],"b");
    await env.versions.restore("p1",version.batchId,{origin:"human",reason:"Restore"});
    expect(projectLayer(await graph(),"b").layout[0]?.x).toBe(12);
    expect(projectLayer(await graph(),"b").nodes[0]?.title).toBe("问题");
  });
  it("directory modes retain independent hierarchy and folders without changing graph edges",async()=>{
    const g=await graph();
    let layout=parseDirectory({mode:"independent",relation:"supports",entries:[],collapsed:[]});
    layout=reparentDirectory(layout,"q","c");
    expect(()=>reparentDirectory(layout,"c","q")).toThrow();
    layout=addFolder(layout,"folder","Folder",null);
    const links=Object.entries(layout.parents!).map(([target,source])=>({source,target}));
    const normalized=normalizeDirectory(layout,g.nodes,links);
    expect(normalized.mode).toBe("independent");expect(normalized.parents).toEqual({q:"c"});
    expect(directoryRows(normalized,g.nodes,links).find(r=>r.id==="q")?.depth).toBe(1);
    expect(g.edges[0]?.sourceId).toBe("q");
    expect(reparentOps(g.nodes,g.edges,"q","c","supports")[0]).toMatchObject({kind:"edge.create",value:{type:"supports"}});
  });
  it("action switches validate, remain independent, and travel with type schemes",()=>{
    const settings=sanitizeSettings({specialNodeActions:{Paper:["locateAll","unknown"],EvidenceRecord:["review"]}});
    expect(actionVisible(settings,"Paper","locateAll")).toBe(false);
    expect(actionVisible(settings,"Paper","addPapers")).toBe(true);
    expect(settings.specialNodeActions.Paper).toEqual(["locateAll"]);
    const imported=importNodeTypes(sanitizeSettings({}),exportNodeTypes(settings));
    expect(imported.ok && imported.settings.specialNodeActions).toEqual(settings.specialNodeActions);
  });
});
