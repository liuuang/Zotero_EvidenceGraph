import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { call } from "./api";
import { clampPanel, parsePanelSizes, type PanelKey, type PanelSizes } from "./panelSizes";

const KEYBOARD_STEP = 16;
/** 拖动时每一帧都在变，停下来再保存。 */
const SAVE_DELAY = 200;

export function usePanelSizes() {
  const [sizes, setSizes] = useState<PanelSizes>({});
  // 只保存用户的改动，避免启动时用空值覆盖已保存的尺寸。
  const changed = useRef(false);

  useEffect(() => {
    void call("getUiState", { key: "panelSizes" })
      .then((text) => {
        if (!changed.current) setSizes(parsePanelSizes(text));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!changed.current) return;
    const timer = setTimeout(() => {
      // 存不下只是下次恢复默认布局。
      void call("setUiState", { key: "panelSizes", value: JSON.stringify(sizes) }).catch(
        () => undefined,
      );
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [sizes]);

  return {
    sizes,
    resize: (key: PanelKey, value: number) => {
      changed.current = true;
      setSizes((current) => ({ ...current, [key]: clampPanel(key, value) }));
    },
    reset: (key: PanelKey) => {
      changed.current = true;
      setSizes((current) => {
        const { [key]: _removed, ...rest } = current;
        return rest;
      });
    },
  };
}

export interface SplitterProps {
  panel: PanelKey;
  /** col：左右拖动改宽度；row：上下拖动改高度。 */
  direction: "col" | "row";
  /** 被调整的面板在分隔条的哪一边。 */
  side: "before" | "after";
  label: string;
  onResize: (key: PanelKey, value: number) => void;
  onReset: (key: PanelKey) => void;
}

/** 面板之间的分隔条：拖动调整尺寸，双击恢复默认，也可以用方向键。 */
export function Splitter(props: SplitterProps): ReactNode {
  const { panel, direction, side, label, onResize, onReset } = props;
  const sign = side === "before" ? 1 : -1;

  const panelSize = (handle: HTMLElement): number => {
    const target = side === "before" ? handle.previousElementSibling : handle.nextElementSibling;
    const rect = target?.getBoundingClientRect();
    return (direction === "col" ? rect?.width : rect?.height) ?? 0;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const start = direction === "col" ? event.clientX : event.clientY;
    const startSize = panelSize(handle);
    const pointerId = event.pointerId;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // 拿不到捕获时，拖动仍然在分隔条范围内有效。
    }
    handle.classList.add("is-dragging");

    const onMove = (move: globalThis.PointerEvent) => {
      const now = direction === "col" ? move.clientX : move.clientY;
      onResize(panel, startSize + sign * (now - start));
    };
    const onEnd = () => {
      handle.classList.remove("is-dragging");
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const [less, more] =
      direction === "col" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (event.key !== less && event.key !== more) return;
    event.preventDefault();
    const change = (event.key === more ? KEYBOARD_STEP : -KEYBOARD_STEP) * sign;
    onResize(panel, panelSize(event.currentTarget) + change);
  };

  return (
    <div
      className={`rg-splitter rg-splitter-${direction}`}
      role="separator"
      aria-orientation={direction === "col" ? "vertical" : "horizontal"}
      aria-label={label}
      tabIndex={0}
      data-testid={`splitter-${panel}`}
      onPointerDown={onPointerDown}
      onDoubleClick={() => onReset(panel)}
      onKeyDown={onKeyDown}
    />
  );
}
