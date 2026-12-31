import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "./l10n";

/**
 * 左侧项目列表里就地改名。打开时全选，回车或点别处保存，Esc 放弃。
 * 名称为空时视为放弃，不提交空名称。
 */
export function ProjectNameInput(props: {
  value: string;
  onDone: (title: string | null) => void;
  /** 默认是项目改名用的 ID；证据卡改节点标题时传别的。 */
  testId?: string;
  label?: string;
  selectAll?: boolean;
  restoreItemFocus?: boolean;
}): ReactNode {
  const { value, onDone } = props;
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    const input=ref.current;
    if(input) {if(props.selectAll !== false) input.select();else input.setSelectionRange(input.value.length,input.value.length);}
  }, []);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title === null || !title.trim() ? null : title);
  };
  return (
    <input
      ref={ref}
      type="text"
      className="rg-project-rename"
      aria-label={props.label ?? t("label-project-title")}
      data-testid={props.testId ?? "project-rename"}
      style={{ width: "100%", boxSizing: "border-box" }}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(draft)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        const input = event.currentTarget;
        const row = props.restoreItemFocus ? input.closest("li") : null;
        finish(event.key === "Enter" ? draft : null);
        if (row) {
          requestAnimationFrame(() => {
            const { activeElement, body } = input.ownerDocument;
            if (activeElement !== body && activeElement !== input) return;
            row.querySelector<HTMLElement>("[data-keyboard-item]")?.focus({ preventScroll: true });
          });
        }
      }}
    />
  );
}
