import {assert} from "chai";
import {Z,waitFor} from "../_helpers";
import {app,seedGraph,openWorkbench,closeWorkbench,frameDoc,byTestId,click,contextMenuOn} from "../p1/_ui";
describe("line mode",function(){this.timeout(90000);it("toggles fixed and free as the first menu item",async()=>{
 const id="line-mode";await seedGraph(id,[{id:"la",type:"Question",title:"A",x:0,y:0},{id:"lb",type:"Idea",title:"B",x:400,y:0}],[{source:"la",target:"lb",type:"supports"}]);
 await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:"la"});
 const edge=()=>frameDoc().querySelector('.react-flow__edge');await waitFor(edge);
 for(let i=0;i<2;i++){
 await contextMenuOn(edge());const fix=await waitFor(()=>byTestId("ctx-fix-line"));assert.equal(frameDoc().querySelector('[role="menu"] button'),fix);
 await click("ctx-fix-line");await waitFor(async()=> (await app().repository.getGraph(id)).anchors.some(a=>a.sourceSide && a.targetSide));
 await contextMenuOn(edge());assert.equal(frameDoc().querySelector('[role="menu"] button'),byTestId("ctx-free-line"));await click("ctx-free-line");
 await waitFor(async()=>!(await app().repository.getGraph(id)).anchors.some(a=>a.sourceSide || a.targetSide));
 }
 await closeWorkbench();
});});
