/** Match the wheel curve used by React Flow / XYFlow in the edit and read views. */
export function wheelZoomFactor(event: {deltaY:number;deltaMode:number;ctrlKey:boolean}, isMac:boolean):number {
  const unit=event.deltaMode===1?0.05:event.deltaMode?1:0.002;
  return 2 ** (-event.deltaY*unit*(event.ctrlKey&&isMac?10:1));
}
