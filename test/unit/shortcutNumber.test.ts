import {expect,it} from "vitest";
import {shortcutNumber,moveInOrder} from "../../src/domain/order";
it("keeps numbers stable when the current type is excluded",()=>{
 const all=["Question","Idea","Method"];
 for(const current of all){
   const visible=all.filter(id=>id!==current);
   expect(visible.map(id=>shortcutNumber(all,id))).toEqual(visible.map(id=>all.indexOf(id)+1));
 }
 expect(shortcutNumber(moveInOrder(all,"Method","Question"),"Method")).toBe(1);
 expect(shortcutNumber(all,"missing")).toBeNull();
 expect(shortcutNumber(Array.from({length:10},(_,i)=>String(i)),"9")).toBeNull();
});
