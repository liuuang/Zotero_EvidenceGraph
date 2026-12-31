import {expect,it} from "vitest";
import {previewBoundary,nearestPreviewTarget} from "../../src/ui/connectionPreview";
it("starts outside-facing previews at the node edge",()=>{
 const box={left:100,top:100,width:200,height:100};
 expect(previewBoundary(box,{x:500,y:150})).toEqual({x:300,y:150});
 expect(previewBoundary(box,{x:0,y:150})).toEqual({x:100,y:150});
 expect(previewBoundary(box,{x:200,y:0})).toEqual({x:200,y:100});
 expect(previewBoundary(box,{x:200,y:400})).toEqual({x:200,y:200});
 expect(previewBoundary(box,{x:400,y:0})!.x).toBeCloseTo(200+200/3);
 expect(previewBoundary(box,{x:400,y:0})!.y).toBe(100);
 expect(previewBoundary(box,{x:210,y:160})).toBeNull();
});

it("snaps to the closest nearby node, excluding source and distant nodes",()=>{
 const boxes=[{id:"a",left:0,top:0,width:100,height:60},{id:"b",left:200,top:0,width:100,height:60},{id:"c",left:200,top:120,width:100,height:60}];
 expect(nearestPreviewTarget(boxes,"a",{x:185,y:30})?.id).toBe("b");
 expect(nearestPreviewTarget(boxes,"a",{x:230,y:140})?.id).toBe("c");
 expect(nearestPreviewTarget(boxes,"a",{x:50,y:30})).toBeNull();
 expect(nearestPreviewTarget(boxes,"a",{x:150,y:90})).toBeNull();
});
