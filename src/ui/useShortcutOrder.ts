import { useRef, type DragEvent } from "react";
import { featureOn } from "../domain/features";
import { creatableTypes, listedTypes } from "../domain/nodeTypes";
import { listedRelations } from "../domain/relationTypes";
import { moveInOrder, shortcutNumber } from "../domain/order";
import { useSettings } from "./settings";

function dropAfter(event: DragEvent<HTMLElement>, horizontal: boolean): boolean {
  const rect = event.currentTarget.getBoundingClientRect();
  return horizontal
    ? event.clientX > rect.left + rect.width / 2
    : event.clientY > rect.top + rect.height / 2;
}

export function useShortcutOrder(group: "nodeTypes" | "relations") {
  const { settings, update } = useSettings();
  const moving = useRef<{ id: string; element: HTMLElement } | null>(null);
  const dropHint = useRef<HTMLElement | null>(null);
  const suppressClick = useRef(false);
  const catalogue = group === "nodeTypes" ? creatableTypes(settings) : listedRelations(settings);
  const enabled = featureOn(settings, "shortcut-tools");

  const clearHint = () => {
    if (dropHint.current) delete dropHint.current.dataset.shortcutDrop;
    dropHint.current = null;
  };
  const clearDrag = () => {
    if (moving.current) delete moving.current.element.dataset.shortcutDragging;
    moving.current = null;
    clearHint();
  };
  return {
    order: settings.order[group],
    catalogue,
    numberFor: (id: string) => shortcutNumber(catalogue, id),
    numbered: enabled,
    consumeClick: () => {
      if (!suppressClick.current) return false;
      suppressClick.current = false;
      return true;
    },
    handlers: (id: string, horizontal = false) => enabled ? ({
      draggable: true,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        clearDrag();
        const element = event.currentTarget;
        element.dataset.shortcutDragging = "true";
        moving.current = { id, element };
        suppressClick.current = true;
        event.stopPropagation();
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-researchgraph-shortcut", id);
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!moving.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        const target = event.currentTarget;
        if (dropHint.current !== target) clearHint();
        if (moving.current.id === id) return;
        const side = dropAfter(event, horizontal) ? "after" : "before";
        if (target.dataset.shortcutDrop !== side) target.dataset.shortcutDrop = side;
        dropHint.current = target;
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (dropHint.current !== event.currentTarget) return;
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX >= rect.left && event.clientX < rect.right &&
            event.clientY >= rect.top && event.clientY < rect.bottom) return;
        clearHint();
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        const from = moving.current?.id;
        if (!from) return;
        event.preventDefault();
        event.stopPropagation();
        clearDrag();
        if (from === id) return;
        const all = group === "nodeTypes" ? listedTypes(settings) : listedRelations(settings);
        const next = moveInOrder(all, from, id, dropAfter(event, horizontal));
        if (next.every((option, index) => option === all[index])) return;
        update({ ...settings, order: { ...settings.order, [group]: next } });
      },
      onDragEnd: () => {
        clearDrag();
        window.setTimeout(() => { suppressClick.current = false; }, 0);
      },
    }) : {},
  };
}
