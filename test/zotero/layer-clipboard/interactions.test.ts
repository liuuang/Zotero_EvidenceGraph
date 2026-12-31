import {assert} from "chai";
import {Z,waitFor} from "../_helpers";
import {app,seedGraph,openWorkbench,closeWorkbench,frameDoc,frameWindow,click,byTestId,contextMenuOn,menuSelect} from "../p1/_ui";
import {createLayerOps,layersFor,projectLayer} from "../../../src/domain/layers";

describe("single layers, positioned clipboard and canvas gestures",function(){
 this.timeout(180000);
 const id="clipboard-ui",a="clipboard-a",b="clipboard-b",other="clipboard-other";
 const pause=(ms=100)=>Z().Promise.delay(ms);
 const graph=()=>app().repository.getGraph(id);
 const node=(n:string):any=>frameDoc().querySelector(`.react-flow__node[data-id="${n}"]`);
 const ids=()=>Array.from(frameDoc().querySelectorAll(".react-flow__node")).map((e:any)=>e.dataset.id).sort();
 const choose = async (id: string) => {
  const element = await waitFor(() => node(id)), w = frameWindow();
  const rect = element.getBoundingClientRect();
  const options = {bubbles:true,cancelable:true,view:w,button:0,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2};
  element.dispatchEvent(new w.PointerEvent("pointerdown",{...options,buttons:1,pointerId:1,isPrimary:true,pointerType:"mouse"}));
  element.dispatchEvent(new w.MouseEvent("mousedown",{...options,buttons:1}));
  element.dispatchEvent(new w.PointerEvent("pointerup",{...options,buttons:0,pointerId:1,isPrimary:true,pointerType:"mouse"}));
  element.dispatchEvent(new w.MouseEvent("mouseup",{...options,buttons:0}));
  element.dispatchEvent(new w.MouseEvent("click",{...options,buttons:0}));
  await waitFor(() => node(id)?.classList.contains("selected"), {label:"node selected"});
  await pause();
 };
 const matrix=()=>new (frameWindow().DOMMatrix)(frameWindow().getComputedStyle(frameDoc().querySelector(".react-flow__viewport")).transform);
 const waitViewportIdle = async () => {
  let previous = matrix(), quiet = 0;
  await waitFor(() => {
   const next = matrix();
   const difference = Math.abs(next.e-previous.e)+Math.abs(next.f-previous.f)+Math.abs(next.a-previous.a);
   quiet = difference < .001 ? quiet + 1 : 0;
   previous = next;
   return quiet >= 3;
  }, {label:"canvas camera settled"});
 };
 const clipboard=(type:string,data:any)=>{const event=new (frameWindow().ClipboardEvent)(type,{bubbles:true,cancelable:true,clipboardData:data});if(type==="paste")event.clipboardData.setData("application/x-researchgraph-nodes",data.getData("application/x-researchgraph-nodes"));frameDoc().body.dispatchEvent(event);assert.isTrue(event.defaultPrevented, type+" handled; payload="+event.clipboardData.getData("application/x-researchgraph-nodes"));return event.clipboardData;};
 before(async()=>{
  assert.include(Z().DataDirectory.dir.replaceAll("\\","/"),"/.scaffold/test/data");
  await seedGraph(id,[{id:a,type:"Idea",title:"A",x:0,y:0},{id:b,type:"Idea",title:"B",x:300,y:0}]);
  await app().mutation.apply(createLayerOps(await graph(),"second","Second"),{projectId:id});
  await app().mutation.apply([{kind:"node.create",value:{id:other,projectId:id,type:"Idea",title:"Other"}}],{projectId:id,layerId:"second"});
  await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:a});await waitFor(()=>node(a));await pause(700);
 });
 after(async()=>{await closeWorkbench();});
 it("single click isolates a layer and All restores hidden layers",async()=>{
  assert.deepEqual(ids(),[a,b]);assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"),"true");assert.equal(byTestId("layer-visible-second").getAttribute("aria-pressed"),"false");await click("layer-item-second");await waitFor(()=>ids().length===1 && !!node(other));
  assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"),"false");assert.equal(byTestId("layer-visible-second").getAttribute("aria-pressed"),"true");
  await click("layer-visible-default");await waitFor(()=>ids().length===3);
  await click("layer-visible-default");await waitFor(()=>ids().length===1);
  await click("layer-show-overview");await waitFor(()=>ids().length===3);
  assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"),"true");
  await click("layer-item-default");await waitFor(()=>ids().length===2);assert.isNull(node(other));
 });
 it("copies and cuts at the pointer; repeated cut paste does not remove the source twice",async()=>{
  await click("view-mode-edit");await choose(a);
  const w=frameWindow(),data=clipboard("copy",new w.DataTransfer());
  await click("layer-item-second");await pause(500);
  const flow=frameDoc().querySelector(".react-flow"),r=flow.getBoundingClientRect(),point={x:r.left+r.width*.4,y:r.top+r.height*.35},m=matrix();
  flow.dispatchEvent(new w.PointerEvent("pointermove",{bubbles:true,clientX:point.x,clientY:point.y}));
  clipboard("paste",data);
  await waitFor(async()=>projectLayer(await graph(),"second").nodes.some((n:any)=>n.id===a));
  const p=projectLayer(await graph(),"second").layout.find((p:any)=>p.nodeId===a)!;
  assert.closeTo(p.x,(point.x-r.left-m.e)/m.a,2);assert.closeTo(p.y,(point.y-r.top-m.f)/m.a,2);
  await click("layer-item-default");await choose(b);const cut=clipboard("cut",new w.DataTransfer());
  assert.include(projectLayer(await graph()).nodes.map((n:any)=>n.id),b);
  await click("layer-item-second");await pause(300);clipboard("paste",cut);
  await waitFor(async()=>!projectLayer(await graph()).nodes.some((n:any)=>n.id===b));
  assert.include(projectLayer(await graph(),"second").nodes.map((n:any)=>n.id),b);
  clipboard("paste",cut);await pause(300);assert.include(projectLayer(await graph(),"second").nodes.map((n:any)=>n.id),b);
  await choose(a);await contextMenuOn(node(a));assert.isOk(byTestId("ctx-cut-nodes"));await menuSelect("copy-nodes");
  const pane=frameDoc().querySelector(".react-flow__pane"),pr=pane.getBoundingClientRect();const before=matrix();
  const at={x:pr.left+120,y:pr.top+180};pane.dispatchEvent(new w.MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,clientX:at.x,clientY:at.y}));await pause();await menuSelect("paste-nodes");
  await waitFor(async()=>Math.abs(projectLayer(await graph(),"second").layout.find((p:any)=>p.nodeId===a).x-(at.x-pr.left-before.e)/before.a)<2);
  await waitFor(() => {
   const transform = new (frameWindow().DOMMatrix)(node(a).style.transform);
   return Math.abs(transform.e-(at.x-pr.left-before.e)/before.a)<2 && node(a).classList.contains("selected");
  }, {label:"positioned paste rendered and selected"});
 });
 it("Escape cancels the move and text fields keep native cut behavior",async()=>{
  await choose(b);const w=frameWindow();const data=clipboard("cut",new w.DataTransfer());
  const input=byTestId("node-title");const event=new w.ClipboardEvent("cut",{bubbles:true,cancelable:true,clipboardData:new w.DataTransfer()});input.dispatchEvent(event);assert.isFalse(event.defaultPrevented);
  frameDoc().body.dispatchEvent(new w.KeyboardEvent("keydown",{key:"Escape",bubbles:true}));frameDoc().body.dispatchEvent(new w.KeyboardEvent("keyup",{key:"Escape",bubbles:true}));await pause();
  await click("layer-item-default");await pause();clipboard("paste",data);
  await waitFor(async()=>projectLayer(await graph()).nodes.some((n:any)=>n.id===b));
  assert.include(projectLayer(await graph(),"second").nodes.map((n:any)=>n.id),b);
  await click("layer-item-second");await pause();
 });
 it("both modes box-select normally and pan only with Control",async()=>{
  const w=frameWindow();
  for(const mode of ["edit","read"]){
   await click(`view-mode-${mode}`);frameDoc().querySelector(".react-flow__controls-fitview").click();await pause(600);await waitViewportIdle();
   const pane=frameDoc().querySelector(".react-flow__pane");pane.setPointerCapture=()=>{};pane.releasePointerCapture=()=>{};
   const r=pane.getBoundingClientRect(),n=node(a).getBoundingClientRect();const before=matrix();
   const x=Math.max(r.left+2,n.left-8),y=Math.max(r.top+2,n.top-8);
   const pe=(type:string,xx:number,yy:number)=>new w.PointerEvent(type,{bubbles:true,cancelable:true,view:w,clientX:xx,clientY:yy,button:0,buttons:type==="pointerup"?0:1,pointerId:1,isPrimary:true,pointerType:"mouse"});
   pane.dispatchEvent(pe("pointerdown",x,y));await pause();pane.dispatchEvent(pe("pointermove",x+2,y+2));await pause();pane.dispatchEvent(pe("pointermove",n.right+8,n.bottom+8));await pause();pane.dispatchEvent(pe("pointerup",n.right+8,n.bottom+8));await pause();
   assert.closeTo(matrix().e,before.e,.1);assert.closeTo(matrix().f,before.f,.1);assert.isTrue(node(a).classList.contains("selected"),"box selects in "+mode);
   frameDoc().querySelector('[data-keyboard-region="canvas"]').focus();w.dispatchEvent(new w.KeyboardEvent("keydown",{key:"Control",ctrlKey:true,bubbles:true}));await pause();
   const start=matrix(),px=r.left+30,py=r.top+30;
   const layoutBefore=JSON.stringify((await graph()).layerLayouts);
   const me=(type:string,xx:number,yy:number)=>new w.MouseEvent(type,{bubbles:true,cancelable:true,view:w,clientX:xx,clientY:yy,button:0,buttons:type==="mouseup"?0:1,ctrlKey:true});
   pane.dispatchEvent(new w.PointerEvent("pointerdown",{bubbles:true,clientX:px,clientY:py,button:0,buttons:1,ctrlKey:true,isPrimary:true,pointerType:"mouse",pointerId:2}));await pause();pane.dispatchEvent(me("mousedown",px,py));w.dispatchEvent(me("mousemove",px+70,py+45));w.dispatchEvent(me("mouseup",px+70,py+45));await pause();
   assert.isAbove(Math.abs(matrix().e-start.e)+Math.abs(matrix().f-start.f),20,"pane pan in "+mode+" "+pane.className+" focus="+frameDoc().activeElement?.tagName);
   const nr=node(a).getBoundingClientRect(),sx=nr.left+nr.width/2,sy=nr.top+nr.height/2,fromNode=matrix();
   node(a).dispatchEvent(me("mousedown",sx,sy));w.dispatchEvent(me("mousemove",sx+60,sy+35));w.dispatchEvent(me("mouseup",sx+60,sy+35));await pause();
   assert.isAbove(Math.abs(matrix().e-fromNode.e)+Math.abs(matrix().f-fromNode.f),20,"Control drag on node pans");
   assert.equal(JSON.stringify((await graph()).layerLayouts),layoutBefore,"pan does not move nodes");
   w.dispatchEvent(new w.KeyboardEvent("keyup",{key:"Control",ctrlKey:false,bubbles:true}));await pause();
  }
 });
});
