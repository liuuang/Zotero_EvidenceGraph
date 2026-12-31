import {describe,it,expect} from "vitest";
import {wheelZoomFactor} from "../../src/ui/wheelZoom";
describe("overview wheel matches canvas zoom",()=>{
  it("normalizes pixel, line and page deltas",()=>{
    const factor=(deltaY:number,deltaMode:number)=>wheelZoomFactor({deltaY,deltaMode,ctrlKey:false},false);
    expect(factor(100,0)).toBeCloseTo(factor(4,1));
    expect(factor(100,0)).toBeCloseTo(factor(0.2,2));
    expect(factor(100,0)*factor(-100,0)).toBeCloseTo(1);
  });
  it("matches platform-specific pinch scaling",()=>{
    const event={deltaY:10,deltaMode:0,ctrlKey:true};
    expect(wheelZoomFactor(event,true)).toBeCloseTo(2**-0.2);
    expect(wheelZoomFactor(event,false)).toBeCloseTo(2**-0.02);
  });
});
