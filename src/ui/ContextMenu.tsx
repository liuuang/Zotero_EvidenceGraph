import {useShortcutOrder} from "./useShortcutOrder";
import {applyOrder} from "../domain/order";
import { QUICK_CREATION_ACTIONS, quickShortcutKey, usableQuickShortcut, type QUICK_MENU_ACTIONS } from "../domain/quickShortcuts";
import { t } from "./l10n";
import { useSettings } from "./settings";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface MenuFocus {
  itemId: string;
  returnTo: HTMLElement | null;
}

export interface MenuItem {
  id: string;
  label: string;
  shortcut?: (typeof QUICK_MENU_ACTIONS)[number];
  onSelect?: (returnToMenu?: () => void) => void;
  danger?: boolean;
  disabled?: boolean;
  children?: MenuItem[];
  numberedChildren?: boolean;
  creationPicker?: boolean;
  /** 在这一项之前画一条分隔线。 */
  separated?: boolean;
}

function menuButtons(menu: HTMLUListElement | null) {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>(":scope > li > button:not(:disabled)") ?? []);
}

function moveMenuFocus(buttons: HTMLButtonElement[], direction: number) {
  if (!buttons.length) return;
  const current = buttons.findIndex((button) => button === button.ownerDocument.activeElement);
  buttons[(Math.max(current, 0) + direction + buttons.length) % buttons.length]?.focus({ preventScroll: true });
}

function MenuList(props: {
  items: readonly MenuItem[];
  onDone: () => void;
  onBack: () => void;
  restoreItem?: (id: string) => void;
  focusItemId?: string;
  className?: string;
  testId?: string;
  numbered?: boolean;
  orderPrefix?: string;
  creationPicker?: boolean;
}): ReactNode {
  const sorting=useShortcutOrder(props.orderPrefix==="change-relation"?"relations":"nodeTypes");
  const { settings } = useSettings();
  const bindings = settings.quickShortcuts;
  const keyOf=(item:MenuItem)=>item.id.slice((props.orderPrefix?.length??0)+1);
  const ordered=props.numbered ? applyOrder(props.items.map(keyOf),sorting.order).map(key=>props.items.find(item=>keyOf(item)===key)!) : props.items;
  const [open, setOpen] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const pendingSubmenuFocus = useRef(false);
  const openSubmenu = () => listRef.current?.querySelector<HTMLUListElement>(
    ":scope > li > .rg-submenu",
  ) ?? null;
  const focusSubmenu = () => menuButtons(openSubmenu())[0]?.focus({ preventScroll: true });
  const selectItem = (item: MenuItem) => {
    const { restoreItem } = props;
    props.onDone();
    item.onSelect?.(restoreItem ? () => restoreItem(item.id) : undefined);
  };

  useLayoutEffect(() => {
    if (!props.focusItemId) return;
    const button = menuButtons(listRef.current).find((entry) => entry.dataset.testid === `ctx-${props.focusItemId}`);
    button?.focus({ preventScroll: true });
  }, [props.focusItemId]);

  useLayoutEffect(() => {
    if (!pendingSubmenuFocus.current) return;
    pendingSubmenuFocus.current = false;
    focusSubmenu();
  }, [open]);

  const shortcutFor = (item: MenuItem): string | undefined => {
    if (!sorting.numbered) return;
    if (item.shortcut) return usableQuickShortcut(bindings, "menu", item.shortcut);
    if (props.numbered) return sorting.numberFor(keyOf(item))?.toString();
  };
  const back = usableQuickShortcut(bindings, props.creationPicker ? "creation" : "menu", "back");
  const creation = props.creationPicker ? {
    previous: usableQuickShortcut(bindings, "creation", "creationPrevious"),
    next: usableQuickShortcut(bindings, "creation", "creationNext"),
    confirm: usableQuickShortcut(bindings, "creation", "creationConfirm"),
    back,
  } : undefined;
  const creationHints = creation && Object.entries(creation).flatMap(([action, key]) =>
    key ? [t(`ctx-create-key-${action}`, { key })] : [],
  );

  useLayoutEffect(() => {
    if (!sorting.numbered) return;
    const choose = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
          event.repeat || event.isComposing || event.keyCode === 229) return;
      if ((event.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable]:not([contenteditable=false])")) return;

      const stop = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      const letter = quickShortcutKey(event);
      const backLetter = letter && letter === bindings.back;
      const creationLetter = letter && QUICK_CREATION_ACTIONS.some((action) => bindings[action] === letter);
      // An open creation picker owns its configured keys even when they overlap menu-wide bindings.
      if (open && (backLetter || (creationLetter && ordered.some((item) => item.id === open && item.creationPicker)))) return;
      if (letter && (backLetter || (creation && creationLetter))) {
        stop();
        const buttons = menuButtons(listRef.current);
        if (letter === back) {
          props.onBack();
        } else if (letter === creation?.confirm) {
          (buttons.find((button) => button === button.ownerDocument.activeElement) ?? buttons[0])?.click();
        } else if (letter === creation?.previous || letter === creation?.next) {
          moveMenuFocus(buttons, letter === creation.previous ? -1 : 1);
        }
        return;
      }
      const key = letter ?? (/^[1-9]$/.test(event.key) ? event.key : undefined);
      if (!key) return;
      const item = ordered.find((entry) => shortcutFor(entry) === key);
      if (!item) {
        if (letter && ordered.some((entry) => entry.shortcut && bindings[entry.shortcut] === letter)) stop();
        return;
      }
      if (!item.shortcut && open) return;
      stop();
      if (item.disabled) return;
      if (item.children) {
        if (open === item.id) focusSubmenu();
        else {
          pendingSubmenuFocus.current = true;
          setOpen(item.id);
        }
        return;
      }
      selectItem(item);
    };
    window.addEventListener("keydown", choose, true);
    return () => window.removeEventListener("keydown", choose, true);
  });

  return (
    <ul
      ref={listRef}
      className={`rg-menu ${props.className ?? ""}`}
      role="menu"
      aria-keyshortcuts={sorting.numbered ? (creation ? Object.values(creation).filter(Boolean).join(" ") || undefined : back) : undefined}
      data-testid={props.testId}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const target = event.target as HTMLElement;
        if (target.closest('[role="menu"]') !== event.currentTarget) return;
        const buttons = menuButtons(event.currentTarget);
        if (!buttons.includes(target as HTMLButtonElement)) return;
        event.preventDefault();
        event.stopPropagation();
        moveMenuFocus(buttons, event.key === "ArrowDown" ? 1 : -1);
      }}
    >
      {ordered.map((item) => {
        const shortcut = shortcutFor(item);
        return (
          <li
            key={item.id}
            role="none"
            className={item.separated ? "is-separated" : undefined}
            onMouseEnter={() => setOpen(item.children ? item.id : null)}
          >
            <button
              {...(props.numbered ? sorting.handlers(keyOf(item)) : {})}
              type="button"
              role="menuitem"
              className={`${item.danger ? "rg-danger" : ""} ${open === item.id ? "is-open" : ""}`}
              disabled={item.disabled}
              aria-haspopup={item.children ? "menu" : undefined}
              aria-expanded={item.children ? open === item.id : undefined}
              aria-keyshortcuts={item.disabled ? undefined : shortcut}
              data-testid={`ctx-${item.id}`}
              onClick={() => {
                if(sorting.consumeClick())return;
                if (item.children) {
                  setOpen(open === item.id ? null : item.id);
                  return;
                }
                selectItem(item);
              }}
            >
              {shortcut && !item.shortcut && <kbd className="rg-menu-key" aria-hidden="true">{shortcut}</kbd>}
              <span>{item.label}</span>
              {(item.children || (shortcut && item.shortcut)) && (
                <span className="rg-menu-end" aria-hidden="true">
                  {shortcut && item.shortcut && <kbd className="rg-menu-key">{shortcut}</kbd>}
                  {item.children && <span className="rg-menu-arrow">›</span>}
                </span>
              )}
            </button>
            {item.children && open === item.id && (
              <MenuList
                items={item.children}
                onDone={props.onDone}
                onBack={() => {
                  const button = openSubmenu()?.parentElement?.querySelector<HTMLButtonElement>(":scope > button");
                  button?.focus({ preventScroll: true });
                  setOpen(null);
                }}
                className="rg-submenu"
                numbered={item.numberedChildren}
                orderPrefix={item.id}
                creationPicker={item.creationPicker}
              />
            )}
          </li>
        );
      })}
      {sorting.numbered && Boolean(creationHints?.length) && (
        <li className="rg-menu-hint" role="presentation">{creationHints?.join(" · ")}</li>
      )}
    </ul>
  );
}

/** 右键菜单。点菜单外、按 Esc、滚动或窗口失去焦点时关闭。 */
export function ContextMenu(props: {
  x: number;
  y: number;
  items: readonly MenuItem[];
  onClose: () => void;
  focus?: MenuFocus;
  onRestore?: (focus: MenuFocus) => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(props.focus ? props.focus.returnTo : document.activeElement as HTMLElement | null);
  const [position, setPosition] = useState({ left: props.x, top: props.y, flip: false });

  // 靠近窗口边缘时往回挪，子菜单放不下时改到左边。
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const view = ref.current!.ownerDocument.defaultView!;
    setPosition({
      left: Math.max(4, Math.min(props.x, view.innerWidth - rect.width - 4)),
      top: Math.max(4, Math.min(props.y, view.innerHeight - rect.height - 4)),
      flip: props.x + rect.width * 2 > view.innerWidth,
    });
  }, [props.x, props.y]);

  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (!doc) return;
    const view = doc.defaultView!;
    const onPointer = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) props.onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        props.onClose();
      }
    };
    const close = () => props.onClose();
    doc.addEventListener("mousedown", onPointer, true);
    doc.addEventListener("contextmenu", onPointer, true);
    doc.addEventListener("keydown", onKey, true);
    doc.addEventListener("wheel", close, true);
    view.addEventListener("blur", close);
    view.addEventListener("resize", close);
    return () => {
      doc.removeEventListener("mousedown", onPointer, true);
      doc.removeEventListener("contextmenu", onPointer, true);
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("wheel", close, true);
      view.removeEventListener("blur", close);
      view.removeEventListener("resize", close);
    };
  }, [props.onClose]);

  // 挂到 body 上并用内联样式定位：放在工作台的网格布局里时，它会被当成网格的一格排到最下面。
  return createPortal(
    <div
      ref={ref}
      className={`rg-context-menu ${position.flip ? "is-flipped" : ""}`}
      style={{ position: "fixed", zIndex: 1000, left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <MenuList
        items={props.items}
        onDone={props.onClose}
        onBack={() => {
          props.onClose();
          returnTo.current?.focus({ preventScroll: true });
        }}
        restoreItem={props.onRestore ? (itemId) => props.onRestore?.({ itemId, returnTo: returnTo.current }) : undefined}
        focusItemId={props.focus?.itemId}
        testId="context-menu"
      />
    </div>,
    document.body,
  );
}
