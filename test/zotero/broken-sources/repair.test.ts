import {assert} from "chai";
import {Z,createPaper,waitFor} from "../_helpers";
import {app,seedGraph,openWorkbench,closeWorkbench,byTestId,click,contextMenuOn,menuSelect,waitTestId} from "../p1/_ui";
describe("source repair entry",function(){this.timeout(90000);
it("opens project source issues without selecting the broken node",async()=>{
 const id="repair-entry";
 await seedGraph(id,[{id:"normal",type:"Question",title:"Normal",x:0,y:0}],[]);
 await app().mutation.apply([{kind:"evidence.create",value:{id:"missing-evidence",library:"u",itemKey:"MISSING1",quote:"Missing source excerpt"}},{kind:"node.create",value:{id:"missing-node",projectId:id,type:"EvidenceRecord",title:"Missing evidence",evidenceId:"missing-evidence"}}],{projectId:id});
 await app().mutation.apply([{kind:"paperLink.create",value:{id:"missing-link",projectId:id,nodeId:"normal",library:"u",itemKey:"MISSING2",relation:"cites"}}],{projectId:id});
 await app().mutation.apply([{kind:"evidenceLink.create",value:{id:"missing-evidence-link",projectId:id,nodeId:"normal",evidenceId:"missing-evidence",relation:"supports"}}],{projectId:id});
 await openWorkbench();Z().ResearchGraph.hooks.dispatch({type:"focusNode",projectId:id,nodeId:"normal"});
 await waitFor(()=>byTestId("show-broken-sources"));
 const paperCard = await waitFor(() => byTestId("paper-link-MISSING2"));
 const evidenceCard = await waitFor(() => byTestId("evidence-card-missing-evidence"));
 assert.isNotEmpty(paperCard.style.borderColor, "the card border shows its relation");
 assert.notEqual(paperCard.style.borderColor, evidenceCard.style.borderColor, "citing and supporting stay visually distinct");
 assert.isOk(paperCard.querySelector('[data-testid="source-review-missing-link"]'));
 assert.lengthOf(paperCard.querySelectorAll("button"), 0, "source actions are in the context menu");
 assert.isNull(byTestId("sources-add-paper"));
 assert.equal(byTestId("source-filter-kind").value,"all");
 await contextMenuOn(paperCard);
 assert.lengthOf(byTestId("context-menu").querySelectorAll('[data-testid="ctx-source-unlink"]'), 1);
 assert.isOk(byTestId("ctx-source-rebind"), "individual link can still be rebound");
 assert.isOk(byTestId("ctx-repair-selected"), "project-wide repair is distinguishable");
 await contextMenuOn(evidenceCard);
 await waitFor(() => !byTestId("ctx-source-rebind"));
 assert.isOk(byTestId("ctx-repair-selected"), "evidence source can be repaired from its card");
 await menuSelect("source-unlink");
 await waitFor(async()=>!(await app().repository.getGraph(id)).evidenceLinks.some(link=>link.id==="missing-evidence-link"));
 await click("show-broken-sources");
 const panel=await waitFor(()=>byTestId("broken-sources-panel"));assert.include(panel.textContent,"Missing evidence");assert.isOk(panel.querySelector('[data-testid="repair-selected"]'));
 await click("repair-unlink-missing-link");
 await waitFor(async()=>!(await app().repository.getGraph(id)).paperLinks.some(link=>link.id==="missing-link"));
 assert.isTrue((await app().repository.getGraph(id)).nodes.some(node=>node.id==="normal"));
 await closeWorkbench();
});

it("dismisses the missing attachment notice after five seconds", async () => {
  const projectId = "open-missing-attachment";
  const nodeId = "missing-attachment-question";
  const paper = await createPaper("Paper without an attachment");
  await seedGraph(projectId, [{ id: nodeId, type: "Question", title: "Open original", x: 0, y: 0 }]);
  await app().mutation.apply([{
    kind: "paperLink.create",
    value: { projectId, nodeId, library: "u", itemKey: paper.key, relation: "cites" },
  }], { projectId });

  await openWorkbench();
  try {
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId });
    await contextMenuOn(await waitTestId(`paper-link-${paper.key}`));
    await menuSelect("source-open");
    const notice = await waitTestId("notice");
    const shown = Date.now();
    assert.match(notice.textContent, /找不到附件或文件|attachment or file not found/);
    await Z().Promise.delay(3500);
    assert.equal(byTestId("notice"), notice);
    await waitFor(() => !byTestId("notice"), { label: "missing attachment notice expires", timeout: 3500 });
    assert.isAtLeast(Date.now() - shown, 4700);
  } finally {
    await closeWorkbench();
  }
});
});
