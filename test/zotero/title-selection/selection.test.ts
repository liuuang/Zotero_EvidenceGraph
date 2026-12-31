import {assert} from "chai";
import {Z,waitFor} from "../_helpers";
import {seedGraph,openWorkbench,closeWorkbench,frameDoc,frameWindow,byTestId,click,contextMenuOn,menuSelect} from "../p1/_ui";
describe("title cursor",function(){this.timeout(90000);it("selects new titles and places rename cursor at the end",async()=>{
 try {
 const id="title-cursor";await seedGraph(id,[{id:"ta",type:"Idea",title:"Existing title",x:0,y:0}],[]);
 await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:"ta"});
 await waitFor(()=>frameDoc().querySelector('.react-flow__node[data-id="ta"]'));await click("view-mode-edit");
 await contextMenuOn(byTestId("directory-node-ta"));await menuSelect("edit");
 let input=await waitFor(()=>byTestId("node-title-inline"),{label:"rename editor"});assert.equal(input.selectionStart,input.value.length);assert.equal(input.selectionEnd,input.value.length);
 input.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown",{key:"Escape",bubbles:true}));await waitFor(()=>!byTestId("node-title-inline"),{label:"escape rename"});
 await closeWorkbench();await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:"ta"});await waitFor(()=>byTestId("directory-node-ta"));await Z().Promise.delay(200);
 await contextMenuOn(byTestId("directory-node-ta"));await menuSelect("add-child","add-child-Idea");
 input=await waitFor(()=>byTestId("node-title-inline"),{label:"new editor"});await Z().Promise.delay(150);
 if(frameDoc().activeElement!==input || input.selectionStart!==0 || input.selectionEnd!==input.value.length) throw new Error(`new title selection ${input.selectionStart}:${input.selectionEnd}/${input.value.length} focused=${frameDoc().activeElement===input}`);
 await closeWorkbench();
 } catch(error) {throw new Error(String(error));}
});});
