import {beforeEach,describe,it,expect} from "vitest";
import {createEnv,seedProject,type Env} from "./_helpers";
import {createLayerOps,projectLayer,layersFor,pierceOps} from "../../src/domain/layers";
import {pasteNodePlan,type NodeClipboard} from "../../src/domain/nodeClipboard";

describe("node clipboard transactions",()=>{
 let env:Env;
 const graph=async()=>(await env.repository.getGraph("p1"))!;
 const clip=(mode:"copy"|"cut"="cut"):NodeClipboard=>({projectId:"p1",sourceLayerId:"default",nodeIds:["a","b"],mode,token:"local",positions:[{nodeId:"a",x:20,y:40},{nodeId:"b",x:120,y:240}]});
 beforeEach(async()=>{
  env=await createEnv();await seedProject(env);
  await env.mutation.apply([
   {kind:"node.create",value:{id:"a",projectId:"p1",type:"Idea",title:"A"}},
   {kind:"node.create",value:{id:"b",projectId:"p1",type:"Idea",title:"B"}},
   {kind:"edge.create",value:{id:"ab",projectId:"p1",sourceId:"a",targetId:"b",type:"supports"}},
   {kind:"paperLink.create",value:{id:"pa",projectId:"p1",nodeId:"a",library:"u",itemKey:"PAPER001"}},
   {kind:"evidence.create",value:{id:"ev",library:"u",itemKey:"PAPER001",quote:"Example"}},
   {kind:"evidenceLink.create",value:{id:"ea",projectId:"p1",nodeId:"a",evidenceId:"ev",relation:"supports"}},
  ],{projectId:"p1"});
  await env.mutation.apply(createLayerOps(await graph(),"target","Target"),{projectId:"p1"});
 });
 it("copies shared nodes at the pointer with relative positions intact",async()=>{
  const plan=pasteNodePlan(await graph(),clip("copy"),"target",{x:500,y:600});
  await env.mutation.apply(plan.ops,{projectId:"p1",layerId:"target",layout:plan.layout});
  expect(projectLayer(await graph()).nodes).toHaveLength(3);
  expect(projectLayer(await graph(),"target").layout).toEqual(expect.arrayContaining([expect.objectContaining({nodeId:"a",x:500,y:600}),expect.objectContaining({nodeId:"b",x:600,y:800})]));
 });
 it("moves memberships and evidence together and undoes both membership and layout",async()=>{
  const plan=pasteNodePlan(await graph(),clip(),"target",{x:500,y:600});
  await env.mutation.apply(plan.ops,{projectId:"p1",layerId:"target",layout:plan.layout});
  let g=await graph();expect(projectLayer(g).nodes.map(n=>n.id)).toEqual(["q"]);
  const dest=projectLayer(g,"target");expect(dest.edges.map(x=>x.id)).toEqual(["ab"]);
  expect(dest.paperLinks.map(x=>x.id)).toEqual(["pa"]);expect(dest.evidenceLinks.map(x=>x.id)).toEqual(["ea"]);
  expect(g.evidence.some(x=>x.id==="ev")).toBe(true);
  await env.mutation.undo("p1");g=await graph();expect(projectLayer(g).nodes).toHaveLength(3);expect(projectLayer(g,"target").nodes).toHaveLength(0);
  expect((g.layerLayouts ?? []).filter(x=>x.layerId==="target")).toEqual([]);
  await env.mutation.redo("p1");expect(projectLayer(await graph(),"target").nodes).toHaveLength(2);
 });
 it("same-layer cut only repositions; abandoned plans do not mutate graph",async()=>{
  const g=await graph();const before=JSON.stringify(g);const plan=pasteNodePlan(g,clip(),"default",{x:-80,y:0});expect(JSON.stringify(g)).toBe(before);
  await env.mutation.apply(plan.ops,{projectId:"p1",layerId:"default",layout:plan.layout});expect(projectLayer(await graph()).edges).toHaveLength(1);
 });
 it("removes global piercing without deleting other layer memberships",async()=>{
  await env.mutation.apply(createLayerOps(await graph(),"third","Third"),{projectId:"p1"});
  await env.mutation.apply(pierceOps(await graph(),["a"]),{projectId:"p1"});
  const c=clip();c.nodeIds=["a"];const plan=pasteNodePlan(await graph(),c,"target",{x:0,y:0});
  await env.mutation.apply(plan.ops,{projectId:"p1",layerId:"target",layout:plan.layout});
  const g=await graph();expect(projectLayer(g,"third").nodes.map(n=>n.id)).toContain("a");expect(layersFor(g).globalNodeIds).not.toContain("a");expect(g.nodes).toHaveLength(3);
  expect(g.edges).toHaveLength(0);await env.mutation.undo("p1");expect((await graph()).edges).toHaveLength(1);
 });
 it("rejects invalid destinations and rolls back the entire transaction on invalid layout",async()=>{
  const g=await graph();expect(()=>pasteNodePlan(g,clip(),"missing",{x:0,y:0})).toThrow();
  const plan=pasteNodePlan(g,clip(),"target",{x:0,y:0});
  await expect(env.mutation.apply(plan.ops,{projectId:"p1",layerId:"target",layout:[{nodeId:"missing",x:0,y:0}]})).rejects.toThrow();
  expect(projectLayer(await graph()).nodes).toHaveLength(3);
 });
});
