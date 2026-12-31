import {assert} from "chai";
import {Z,waitFor} from "../_helpers";
import {app,seedGraph,openWorkbench,closeWorkbench,waitTestId,byTestId,fill,click} from "../p1/_ui";
describe("evidence naming",function(){this.timeout(90000);
it("keeps source separate and uses custom names or source defaults",async()=>{
 const id="evidence-naming";
 await seedGraph(id,[{id:"target",type:"Question",title:"Question",x:0,y:0}],[]);
 await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:"target"});
 await waitFor(()=>byTestId("node-title")?.value === "Question",{label:"focused evidence target"});
 for(const [quote,name,expected] of [["Selected words","","Selected words"],["Original passage","My name","My name"],["","","Paper title"]]){
 Z().ResearchGraph.hooks.dispatch({type:"createEvidence",drafts:[{paper:{library:"u",itemKey:"TEST0001"},attachmentKey:null,annotationKey:null,pageIndex:null,pageLabel:null,quote,title:"Paper title"}]});
 const input=await waitTestId("evidence-name");assert.equal(input.placeholder,quote||"Paper title");
 await waitFor(()=>!byTestId("evidence-submit")?.disabled,{label:"evidence targets loaded"});
 assert.equal(byTestId("target-node").value,quote === "Selected words" ? "target" : "");assert.equal(byTestId("evidence-relation").value,"");assert.isNull(byTestId("evidence-finding"));assert.isNull(byTestId("evidence-rationale"));
 await fill("evidence-name",name);await fill("evidence-description","My description");
 await click("evidence-submit");await waitFor(()=>!byTestId("evidence-submit"));
 const graph=await app().repository.getGraph(id);const node=graph.nodes.find(n=>n.title===expected);
 assert.lengthOf(graph.evidenceLinks,0);assert.isOk(node);assert.equal(node.body,"My description");assert.equal(graph.evidence.find(e=>e.id===node.evidenceId).quote,quote);
 }
 Z().ResearchGraph.hooks.dispatch({type:"createEvidence",drafts:[{paper:{library:"u",itemKey:"TEST0001"},attachmentKey:null,annotationKey:null,pageIndex:null,pageLabel:null,quote:"Linked evidence",title:"Paper"}]});
 await waitTestId("evidence-name");await waitFor(()=>!byTestId("evidence-submit").disabled);
 await fill("target-node","target");await fill("evidence-relation","supports");await click("evidence-submit");
 await waitFor(()=>!byTestId("evidence-submit"));
 const linked=await app().repository.getGraph(id);assert.lengthOf(linked.evidenceLinks,1);assert.equal(linked.evidenceLinks[0].nodeId,"target");assert.equal(linked.evidenceLinks[0].relation,"supports");
 await closeWorkbench();
});});
