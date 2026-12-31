import { NODE_LAYER_DRAG, readNodeLayerDrag } from "./nodeLayerDrag";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { defaultLayerId, createLayerOps, deleteLayerOps, layerPatch, layerTree, layerWithDescendants, layersFor, setLayerParentOps, pierceOps, shareNodesOps } from "../domain/layers";
import type { Operation } from "../domain/model";
import type { WorkbenchSettings } from "../domain/settings";
import type { ProjectGraph } from "../shared/api";
import { call, newId } from "./api";
import { ContextMenu } from "./ContextMenu";
import { ProjectNameInput } from "./ProjectNameInput";
import { Caret } from "./common";
import { t } from "./l10n";
import { handleItemRegionKeyDown } from "./itemKeyboard";
import { Hint, useNodeTypes } from "./settings";

import { parseLayerViews, type LayerViews, type LayerOverviewMode, type LayerViewport } from "../domain/layerViews";
export type { LayerViewport } from "../domain/layerViews";
export function useLayerViews() {
  const [views, setViews] = useState<LayerViews>(() => parseLayerViews(null));
  const changed = useRef(false);
  useEffect(() => { void call("getUiState", { key: "layerViews" }).then(raw => {
    if (!changed.current) setViews(parseLayerViews(raw));
  }).catch(() => undefined); }, []);
  const update = (fn: (current: LayerViews) => LayerViews) => { changed.current = true; setViews(fn); };
  useEffect(() => {
    if (!changed.current) return;
    const timer = setTimeout(() => { void call("setUiState", { key: "layerViews", value: JSON.stringify(views) }).catch(() => undefined); }, 200);
    return () => clearTimeout(timer);
  }, [views]);
  return {
    views,
    viewport: (projectId: string, layerId: string, viewport: LayerViewport) => update(v => ({ ...v, viewports: { ...v.viewports, [`${projectId}:${layerId}`]: viewport } })),
    select: (projectId: string, layerId: string) => update(v => ({ ...v, selected: { ...v.selected, [projectId]: layerId }, hidden: { ...v.hidden, [projectId]: (v.hidden[projectId] ?? []).filter(id => id !== layerId) } })),
    show: (projectId: string, ids: string[]) => update(v => ({...v, hidden:{...v.hidden,[projectId]:(v.hidden[projectId] ?? []).filter(id => !ids.includes(id))}})),
    toggle: (projectId: string, layerId: string) => update(v => {
      const hidden = v.hidden[projectId] ?? [];
      return { ...v, hidden: { ...v.hidden, [projectId]: hidden.includes(layerId) ? hidden.filter(id => id !== layerId) : [...hidden, layerId] } };
    }),
    mode: (projectId: string, mode: LayerOverviewMode) => update(v => ({ ...v, modes: { ...v.modes, [projectId]: mode } })),
  };
}



export function LayerControls(props:{hidden:string[];onToggleVisibility:(id:string)=>void;nodeDropTarget?:string|null;graph:ProjectGraph;layerId:string;multi:boolean;layersOn:boolean;picked:string[];renameShortcuts?:WorkbenchSettings["shortcuts"];onPick:(ids:string[])=>void;onSelect:(id:string)=>void;onFocusNode:(id:string)=>void;onApply:(ops:Operation[])=>Promise<unknown>;onError:(error:unknown)=>void}):ReactNode {
  const {graph,layerId}=props;
  const types=useNodeTypes();
  const state=layersFor(graph),layer=state.layers.find(l=>l.id===layerId)!;
  const liveNodeIds = new Set(graph.nodes.map(node => node.id));
  // 列表按树的顺序排：Shift 范围按看到的顺序算。
  const tree=layerTree(state);
  const order=tree.map(x=>x.layer.id);
  const [collapsed,setCollapsed]=useState<string[]>([]);
  const hasChildren=(id:string)=>state.layers.some(x=>x.parentId===id);
  const hiddenByCollapse=(l:{parentId?:string})=>{for(let p=l.parentId;p;p=state.layers.find(x=>x.id===p)?.parentId)if(collapsed.includes(p))return true;return false;};
  const [dragging,setDragging]=useState<string|null>(null);
  const [dropOn,setDropOn]=useState<string|null>(null);
  const canDrop=(target:string|undefined)=>!!dragging&&(target===undefined||!layerWithDescendants(state,dragging).includes(target));
  const drop=(target:string|undefined)=>{const id=dragging;setDragging(null);setDropOn(null);if(!id||!canDrop(target))return;if(state.layers.find(x=>x.id===id)?.parentId===target)return;void run(()=>setLayerParentOps(graph,id,target));};
  // Ctrl 点击：加入或移出多选；Shift 点击：从当前层选到这一层。两层以上自动进多图层视图。
  const picked=props.picked;
  const pick=(event:{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean},id:string)=>{
    const ids=order;
    const base=props.multi&&picked.length?picked:[layerId];
    if(event.shiftKey){const from=ids.indexOf(base[base.length-1]??layerId),to=ids.indexOf(id);const range=ids.slice(Math.min(from,to),Math.max(from,to)+1);props.onPick(range.length>1?range:[]);if(range.length<=1)props.onSelect(id);return;}
    if(event.ctrlKey||event.metaKey){const next=base.includes(id)?base.filter(x=>x!==id):[...base,id];const ordered=ids.filter(x=>next.includes(x));if(ordered.length>1)props.onPick(ordered);else{props.onPick([]);props.onSelect(ordered[0]??id);}return;}
    props.onSelect(id);
  };
  const [renaming,setRenaming]=useState<string|null>(null);
  const [menu,setMenu]=useState<{x:number;y:number;layerId?:string}|null>(null);
  const run=async(ops:()=>Operation[],done?:()=>void)=>{try{const result=await props.onApply(ops());if(result)done?.();}catch(error){props.onError(error);}};
  // 节点拖入图层是添加归属；图层拖入图层仍然是改父级。
  const nodeDrag = (transfer:DataTransfer) => Array.from(transfer.types).includes(NODE_LAYER_DRAG);
  const dropNodes = (transfer:DataTransfer, target:string) => {
    const ids=readNodeLayerDrag(transfer,graph.project.id,graph.nodes.map(n=>n.id));
    setDropOn(null);
    if(!ids.length)return;
    if(target==="__all") {
      if(ids.every(id=>state.globalNodeIds?.includes(id)))return;
      void run(()=>pierceOps(graph,ids));
    } else {
      const layer=state.layers.find(l=>l.id===target);
      if(!layer || ids.every(id=>layer.nodeIds.includes(id)))return;
      void run(()=>shareNodesOps(graph,ids,target));
    }
  };
  // 图层关掉时整块不显示。
  if(!props.layersOn)return null;
  return <section
    className="rg-section"
    data-testid="layer-controls"
    data-keyboard-region="layers"
    tabIndex={0}
    onKeyDown={event=>handleItemRegionKeyDown(event,{
      selectAll:()=>props.onPick(state.layers.map(layer=>layer.id)),
      clear:()=>props.onPick([]),
      rename: props.renameShortcuts && !menu ? {
        bindings: props.renameShortcuts,
        run: (id: string) => {
          if (id === "__all" || !state.layers.some(layer => layer.id === id)) return false;
          setRenaming(id);
          return true;
        },
      } : undefined,
    })}
    style={{padding:"8px 6px",borderTop:"1px solid var(--rg-border)",borderBottom:"1px solid var(--rg-border)"}}
  >
    {props.layersOn && <>
    <h3 style={{margin:"0 0 6px"}}>{t("layers-title")}</h3>
    {/* 图层和项目一样直接铺开：点击切换，双击改名，右键新建、改名、删除；
        Ctrl/Shift 多选或点“全部”即进多图层视图，不再单独设开关。 */}
    <ul className="rg-list" data-testid="layer-list" onContextMenu={event=>{if(event.isDefaultPrevented())return;event.preventDefault();setMenu({x:event.clientX,y:event.clientY});}}>
      <li>
        {/* “全部”是所有图层的根：点一下看全部图层；把图层拖到这里就回到顶层。 */}
        <button type="button" data-testid="layer-show-overview" data-layer-drop-id="__all" data-keyboard-item data-keyboard-id="__all"
          style={props.nodeDropTarget==="__all"||dropOn==="__all"?{outline:"2px solid var(--rg-accent)",background:"var(--rg-surface)"}:undefined} title={t("layers-all-note")}
          className={[props.multi&&picked.length===state.layers.length?"is-active":"",dropOn==="__all"?"is-menu":""].join(" ").trim()}
          onClick={()=>props.onPick(state.layers.map(x=>x.id))}
          onDragOver={event=>{if(nodeDrag(event.dataTransfer)){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="copy";setDropOn("__all");return;}if(canDrop(undefined)){event.preventDefault();setDropOn("__all");}}}
          onDragLeave={()=>setDropOn(null)} onDrop={event=>{event.preventDefault();event.stopPropagation();if(nodeDrag(event.dataTransfer)){dropNodes(event.dataTransfer,"__all");return;}drop(undefined);}}>
          <span style={{flex:1}}>{t("layers-all")}</span>
          <small className="rg-muted">{state.layers.length}</small>
        </button>
      </li>
      {tree.filter(({layer:l})=>!hiddenByCollapse(l)).map(({layer:l,depth})=><li key={l.id} style={{paddingLeft:12+depth*14,display:"flex",alignItems:"center"}}>
        <button type="button" data-testid={`layer-visible-${l.id}`} aria-pressed={!props.hidden.includes(l.id)}
          aria-label={`${t(props.hidden.includes(l.id)?"layer-show":"layer-hide")}: ${l.title||t("layer-default")}`}
          title={t(props.hidden.includes(l.id)?"layer-show":"layer-hide")}
          style={{width:24,flex:"0 0 24px",padding:3,opacity:props.hidden.includes(l.id)?0.4:1}}
          onClick={()=>props.onToggleVisibility(l.id)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>
            {props.hidden.includes(l.id)&&<path d="m3 3 18 18"/>}
          </svg>
        </button>
        {renaming===l.id
          ? <ProjectNameInput
              value={l.title||t("layer-default")}
              testId={`layer-rename-input-${l.id}`}
              label={t("layer-name")}
              selectAll={false}
              restoreItemFocus
              onDone={title=>{
                const value=title?.trim();
                setRenaming(null);
                if(value&&value!==(l.title||t("layer-default")))void run(()=>[layerPatch(graph.project.id,{...state,layers:state.layers.map(x=>x.id===l.id?{...x,title:value}:x)})]);
              }}/>
          : <button type="button" data-testid={`layer-item-${l.id}`} data-layer-drop-id={l.id} data-keyboard-item data-keyboard-id={l.id} draggable
              style={{flex:1,minWidth:0,opacity:props.hidden.includes(l.id)?0.5:1,...(props.nodeDropTarget===l.id||dropOn===l.id?{outline:"2px solid var(--rg-accent)",background:"var(--rg-surface)"}:{})}}
              className={[(props.multi&&picked.length>1?picked.includes(l.id):l.id===layerId)?"is-active":"",menu?.layerId===l.id||dropOn===l.id?"is-menu":""].join(" ").trim()}
              onClick={event=>pick(event,l.id)} onDoubleClick={()=>setRenaming(l.id)}
              onDragStart={event=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",l.id);setDragging(l.id);}}
              onDragEnd={()=>{setDragging(null);setDropOn(null);}}
              onDragOver={event=>{if(nodeDrag(event.dataTransfer)){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="copy";setDropOn(l.id);return;}if(canDrop(l.id)&&dragging!==l.id){event.preventDefault();setDropOn(l.id);}}}
              onDragLeave={()=>setDropOn(x=>x===l.id?null:x)} onDrop={event=>{event.preventDefault();event.stopPropagation();if(nodeDrag(event.dataTransfer)){dropNodes(event.dataTransfer,l.id);return;}drop(l.id);}}
              onContextMenu={event=>{event.preventDefault();setMenu({x:event.clientX,y:event.clientY,layerId:l.id});}}>
              {hasChildren(l.id)
                ? <span role="button" aria-label={t(collapsed.includes(l.id)?"settings-types-expand":"settings-types-collapse")} data-testid={`layer-toggle-${l.id}`} style={{width:12,flex:"none",textAlign:"center"}}
                    onClick={event=>{event.stopPropagation();setCollapsed(c=>c.includes(l.id)?c.filter(x=>x!==l.id):[...c,l.id]);}}><Caret open={!collapsed.includes(l.id)}/></span>
                : <span style={{width:12,flex:"none"}}/>}
              <span style={{flex:1,minWidth:0,overflow:"hidden",textOverflow:"ellipsis"}}>{l.title||t("layer-default")}</span>
              <small className="rg-muted">{l.nodeIds.filter(id => liveNodeIds.has(id)).length}</small>
            </button>}
      </li>)}
    </ul>
    {menu && <ContextMenu x={menu.x} y={menu.y} onClose={()=>setMenu(null)} items={[
      {id:"layer-new",label:t("layer-create"),onSelect:()=>{const id=newId();void run(()=>createLayerOps(graph,id,t("layer-new")),()=>{props.onSelect(id);setRenaming(id);});}},
      ...(menu.layerId?[
        {id:"layer-new-child",label:t("layer-create-child"),onSelect:()=>{const id=newId(),parent=menu.layerId!;setCollapsed(c=>c.filter(x=>x!==parent));void run(()=>createLayerOps(graph,id,t("layer-new"),parent),()=>{props.onSelect(id);setRenaming(id);});}},
        ...(hasChildren(menu.layerId)?[{id:"layer-view-branch",label:t("layer-view-branch"),separated:true,onSelect:()=>props.onPick(layerWithDescendants(state,menu.layerId!).sort((a,b)=>order.indexOf(a)-order.indexOf(b)))}]:[]),
        ...(state.layers.find(x=>x.id===menu.layerId)?.parentId?[{id:"layer-to-top",label:t("layer-to-top"),onSelect:()=>void run(()=>setLayerParentOps(graph,menu.layerId!,undefined))}]:[]),
        {id:"layer-rename",label:t("ctx-project-rename"),separated:true,onSelect:()=>setRenaming(menu.layerId!)},
        {id:"layer-delete",label:t("layer-delete"),danger:true,disabled:state.layers.length===1,separated:true,
          onSelect:()=>{const id=menu.layerId!;void run(()=>deleteLayerOps(graph,id),()=>{if(id===layerId)props.onSelect(state.layers.find(l=>l.id!==id)!.id);});}},
      ]:[]),
    ]}/>}
    </>}
  </section>;
}
