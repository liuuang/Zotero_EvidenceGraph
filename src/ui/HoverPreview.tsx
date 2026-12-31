import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { GraphNode, PaperKey } from "../domain/model";
import type { EvidenceLocator } from "../domain/source";
import type { HoverPreview as HoverPreviewMode } from "../domain/settings";
import type { ProjectGraph } from "../shared/api";
import { call } from "./api";
import { snapshotOf } from "./common";
import { t } from "./l10n";
import { PREVIEW_WIDTH, lastError, renderPage } from "./pagePreview";
import { useSettings } from "./settings";

/** 要预览的内容：文献节点看文献，证据节点看摘录和它所在的页。 */
interface Target {
  paper: PaperKey;
  locator: EvidenceLocator;
  quote?: string;
  finding?: string;
  page?: string | null;
}

/** 只有文献和证据节点有预览；其余节点返回 null。 */
export function previewTarget(node: GraphNode, graph: ProjectGraph): Target | null {
  if (node.evidenceId) {
    const evidence = graph.evidence.find((e) => e.id === node.evidenceId);
    if (!evidence) return null;
    const paper = { library: evidence.library, itemKey: evidence.itemKey };
    return {
      paper,
      locator: {
        paper,
        attachmentKey: evidence.attachmentKey,
        annotationKey: evidence.annotationKey,
        pageIndex: evidence.pageIndex,
      },
      quote: evidence.quote,
      finding: evidence.finding,
      page:
        evidence.pageLabel ?? (evidence.pageIndex === null ? null : String(evidence.pageIndex + 1)),
    };
  }
  if (node.paperLibrary && node.paperItemKey) {
    const paper = { library: node.paperLibrary, itemKey: node.paperItemKey };
    return { paper, locator: { paper, pageIndex: 0 } };
  }
  return null;
}

const CARD_WIDTH = PREVIEW_WIDTH + 18;
const QUOTE_LIMIT = 220;

/**
 * 悬停预览卡：放在节点旁边，不挡住节点；鼠标不能进入卡片（只是看）。
 * 页面图在后台画，画好前先显示文字，画不出来就只有文字。
 * 样式写在行内：开发时样式表可能还是旧的。
 */
export function HoverPreviewCard(props: {
  target: Target;
  graph: ProjectGraph;
  anchor: { left: number; right: number; top: number };
  mode: HoverPreviewMode;
}): ReactNode {
  const { target, graph, anchor, mode } = props;
  // 开发设置里打开“显示对象 ID”时，失败时也显示具体原因，方便排查。
  const showDetails = useSettings().settings.dev.showIds;
  const [image, setImage] = useState<string | null | "loading">(mode === "page" ? "loading" : null);
  /** 没有页面图时说明原因：本机没有 PDF，或者渲染失败。 */
  const [missing, setMissing] = useState<"no-pdf" | "failed" | null>(null);

  useEffect(() => {
    if (mode !== "page") return;
    let live = true;
    void call("previewSource", { locator: target.locator })
      .then(async (source) => {
        if (!source) return { url: null, reason: "no-pdf" as const };
        // 证据没有页码时，按摘录原文在 PDF 里找页。
        const url = await renderPage({ ...source, search: target.quote });
        return { url, reason: url ? null : ("failed" as const) };
      })
      .catch(() => ({ url: null, reason: "failed" as const }))
      .then(({ url, reason }) => {
        if (!live) return;
        setImage(url);
        setMissing(reason);
      });
    return () => {
      live = false;
    };
  }, [mode, target.locator]);

  const view = document.defaultView!;
  const fitsRight = anchor.right + 12 + CARD_WIDTH < view.innerWidth;
  const left = fitsRight ? anchor.right + 12 : Math.max(8, anchor.left - 12 - CARD_WIDTH);
  // 先和节点顶部对齐；卡片画出来后量一下高度，超出窗口底部就往上挪。
  const card = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(Math.max(8, anchor.top));
  useLayoutEffect(() => {
    const height = card.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(anchor.top, view.innerHeight - height - 8)));
  }, [anchor.top, image, missing, view]);
  const snapshot = snapshotOf(graph, target.paper);
  const quote =
    target.quote && target.quote.length > QUOTE_LIMIT
      ? `${target.quote.slice(0, QUOTE_LIMIT)}…`
      : target.quote;

  return createPortal(
    <div
      ref={card}
      data-testid="hover-preview"
      style={{
        position: "fixed",
        left,
        top,
        zIndex: 900,
        width: CARD_WIDTH,
        maxHeight: view.innerHeight - 16,
        overflow: "hidden",
        boxSizing: "border-box",
        padding: 9,
        borderRadius: 6,
        border: "1px solid var(--rg-border)",
        background: "var(--rg-surface)",
        color: "var(--rg-text)",
        boxShadow: "0 6px 20px rgba(0, 0, 0, 0.35)",
        fontSize: 12,
        lineHeight: 1.45,
        pointerEvents: "none",
      }}
    >
      {image === "loading" && (
        <div
          data-testid="hover-preview-loading"
          style={{ height: 40, color: "var(--rg-muted)", display: "flex", alignItems: "center" }}
        >
          {t("preview-rendering")}
        </div>
      )}
      {image && image !== "loading" && (
        <img
          src={image}
          alt=""
          data-testid="hover-preview-image"
          style={{
            display: "block",
            width: PREVIEW_WIDTH,
            marginBottom: 8,
            borderRadius: 3,
            background: "#fff",
          }}
        />
      )}
      {missing && (
        <div data-testid="hover-preview-missing" style={{ color: "var(--rg-muted)", marginBottom: 6 }}>
          {t(missing === "no-pdf" ? "preview-no-pdf" : "preview-failed")}
          {missing === "failed" && showDetails && lastError && (
            <div style={{ fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}>{lastError}</div>
          )}
        </div>
      )}
      {quote && (
        <div
          style={{
            borderInlineStart: "3px solid #e0b400",
            paddingInlineStart: 7,
            marginBottom: 6,
            whiteSpace: "pre-wrap",
          }}
        >
          {quote}
        </div>
      )}
      {target.finding && (
        <div style={{ color: "var(--rg-muted)", marginBottom: 6 }}>{target.finding}</div>
      )}
      <div style={{ fontWeight: 600 }}>{snapshot?.title || target.paper.itemKey}</div>
      <div style={{ color: "var(--rg-muted)" }}>
        {[
          snapshot?.creators,
          snapshot?.year,
          snapshot?.publication,
          target.page ? t("evidence-page", { page: target.page }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </div>,
    document.body,
  );
}
