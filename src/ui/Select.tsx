import {
  Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState,
  type ComponentPropsWithoutRef, type KeyboardEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Props = Omit<ComponentPropsWithoutRef<"select">, "defaultValue" | "multiple" | "size" | "value"> & {
  value: string | number;
};
type OptionProps = ComponentPropsWithoutRef<"option">;

/** 保留原生下拉框的字段和值，选项弹层由工作台绘制。 */
export function Select({ children, value, onBlur, ...props }: Props): ReactNode {
  const control = useRef<HTMLSelectElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const [cursor, setCursor] = useState<{ index: number; keyboard: boolean } | null>(null);
  const search = useRef({ text: "", time: 0 });
  const open = cursor !== null && !props.disabled;
  const options = Children.toArray(children).flatMap((option) =>
    isValidElement<OptionProps>(option) && option.type === "option" ? [option.props] : [],
  );
  const enabled = options.flatMap((option, index) => option.disabled ? [] : [index]);
  const matching = options.findIndex((option) => String(option.value ?? option.children) === String(value));
  const selected = matching >= 0 ? matching : enabled[0] ?? -1;
  const active = cursor && enabled.includes(cursor.index) ? cursor.index : selected;
  const optionId = (index: number) => `${id}-${index}`;

  useLayoutEffect(() => {
    if (!open || !control.current || !popup.current) return;
    const anchor = control.current.getBoundingClientRect();
    const list = popup.current;
    const view = list.ownerDocument.defaultView!;
    const margin = 4;
    const below = Math.max(0, view.innerHeight - anchor.bottom - margin * 2);
    const above = Math.max(0, anchor.top - margin * 2);
    const raise = below < Math.min(240, list.scrollHeight) && above > below;
    list.style.minWidth = `${Math.min(anchor.width, view.innerWidth - margin * 2)}px`;
    list.style.maxHeight = `${Math.min(280, raise ? above : below)}px`;
    list.style.left = `${Math.max(margin, Math.min(anchor.left, view.innerWidth - list.offsetWidth - margin))}px`;
    list.style.top = `${raise ? anchor.top - list.offsetHeight - margin : anchor.bottom + margin}px`;
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (!open || active < 0) return;
    popup.current?.ownerDocument.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
  }, [id, open, active]);

  useEffect(() => {
    if (!open || !control.current) return;
    const doc = control.current.ownerDocument;
    const view = doc.defaultView!;
    const close = () => setCursor(null);
    const closeOutside = (event: Event) => {
      const target = event.target as Node;
      if (!control.current?.contains(target) && !popup.current?.contains(target)) close();
    };
    doc.addEventListener("pointerdown", closeOutside, true);
    doc.addEventListener("scroll", closeOutside, true);
    view.addEventListener("resize", close);
    view.addEventListener("blur", close);
    return () => {
      doc.removeEventListener("pointerdown", closeOutside, true);
      doc.removeEventListener("scroll", closeOutside, true);
      view.removeEventListener("resize", close);
      view.removeEventListener("blur", close);
    };
  }, [open]);

  const show = (index: number, keyboard: boolean) => {
    if (!props.disabled && enabled.length) {
      search.current = { text: "", time: 0 };
      setCursor({ index, keyboard });
    }
  };
  const choose = (index: number) => {
    setCursor(null);
    const field = control.current;
    if (!field || !enabled.includes(index) || index === field.selectedIndex) return;
    field.selectedIndex = index;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLSelectElement>) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const { key } = event;
    const use = () => { event.preventDefault(); event.stopPropagation(); };
    if (key === "Enter" || key === " " || key === "F4" || (event.altKey && key === "ArrowDown")) {
      use();
      if (!open) show(selected, true);
      else if (key === "Enter" || key === " ") choose(active);
      else setCursor(null);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
      if (event.ctrlKey || event.metaKey) return;
      use();
      const last = enabled.length - 1;
      if (key === "Home" || key === "End") {
        const next = enabled[key === "Home" ? 0 : last] ?? selected;
        if (open) setCursor({ index: next, keyboard: true });
        else show(next, true);
      } else if (!open) {
        show(selected, true);
      } else if (event.altKey) {
        setCursor(null);
      } else {
        const current = enabled.indexOf(active);
        const step = key === "ArrowDown" ? 1 : -1;
        const next = Math.max(0, Math.min(last, current + step));
        setCursor({ index: enabled[next] ?? selected, keyboard: true });
      }
      return;
    }
    if (!open) return;
    if (key === "Escape") {
      use();
      setCursor(null);
    } else if (key === "Tab") {
      setCursor(null);
    } else if (key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      use();
      const time = Date.now();
      let text = (time - search.current.time < 700 ? search.current.text : "") + key.toLocaleLowerCase();
      if (Array.from(text).every((character) => character === text[0])) text = text[0]!;
      search.current = { text, time };
      const start = enabled.indexOf(active) + (text.length === 1 ? 1 : 0);
      for (let step = 0; step < enabled.length; step++) {
        const index = enabled[(start + step + enabled.length) % enabled.length]!;
        if (control.current?.options[index]?.text.trim().toLocaleLowerCase().startsWith(text)) {
          setCursor({ index, keyboard: true });
          break;
        }
      }
    }
  };

  return (
    <>
      <select
        {...props}
        ref={control}
        value={value}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        onKeyDown={onKeyDown}
        onMouseDown={(event) => {
          props.onMouseDown?.(event);
          if (event.defaultPrevented || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          if (open) setCursor(null);
          else show(selected, false);
        }}
        onClick={(event) => {
          props.onClick?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          if (event.detail === 0 && !open) show(selected, true);
        }}
        onBlur={(event) => {
          onBlur?.(event);
          setCursor(null);
        }}
      >
        {children}
      </select>
      {open && createPortal(
        <div
          id={id}
          ref={popup}
          className="rg-select-options"
          role="listbox"
          aria-label={props["aria-label"] ?? control.current?.labels?.[0]?.textContent ?? undefined}
          onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}
        >
          {options.map((option, index) => (
            <div
              key={index}
              id={optionId(index)}
              role="option"
              aria-selected={selected === index}
              aria-disabled={option.disabled || undefined}
              aria-hidden={option["aria-hidden"]}
              data-keyboard={cursor.keyboard && active === index ? "true" : undefined}
              className="rg-select-option"
              onClick={() => { if (!option.disabled) choose(index); }}
            >
              {option.children}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
