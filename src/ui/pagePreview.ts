/**
 * 用 Zotero 自带的 pdf.js 把 PDF 的一页画成小图，给悬停预览用。
 * Zotero 的 PDF 工作线程只会渲染图片类标注，不能画整页，所以在工作台页面里直接用 pdf.js。
 * pdf.js 是 Zotero 阅读器的内部文件，路径随 Zotero 版本可能变化；加载失败时调用方只显示文字。
 */

import { locateInItems } from "../domain/textLocate";

const PDFJS_URL ="resource://zotero/reader/pdf/build/pdf.mjs";
const WORKER_URL = "resource://zotero/reader/pdf/build/pdf.worker.mjs";
/** 预览图的显示宽度（CSS 像素），按屏幕像素比放大渲染，保证清晰。 */
export const PREVIEW_WIDTH = 260;
const CACHE_LIMIT = 40;

export interface PageSource {
  url: string;
  pageIndex: number;
  /** 高亮框 [x1, y1, x2, y2]，PDF 坐标。 */
  rects: number[][];
  /** 页是否确定。不确定时用 search 在 PDF 里找。 */
  pageKnown: boolean;
  /** 证据的摘录原文：页不确定时按它找页，并把找到的文字画上高亮。 */
  search?: string;
}

/** 按原文找页时最多翻多少页，避免几百页的书卡住。 */
const SEARCH_PAGE_LIMIT = 300;

let library: Promise<any> | null = null;
/** 最近一次失败的原因，排查时在卡片上看（开发设置打开显示 ID 时）。 */
export let lastError: string | null = null;
const cache = new Map<string, Promise<string | null>>();

function loadPdfJs(): Promise<any> {
  if (!library) {
    // 地址放在变量里，打包工具不会试图把它打进工作台脚本。
    const url = PDFJS_URL;
    library = import(/* webpackIgnore: true */ url).then((pdfjs: any) => {
      pdfjs.GlobalWorkerOptions.workerSrc = WORKER_URL;
      return pdfjs;
    });
    library.catch(() => {
      library = null;
    });
  }
  return library;
}

/** 画好的图（data URL）。失败返回 null，同一页同一组高亮只画一次。 */
export function renderPage(source: PageSource): Promise<string | null> {
  const key = `${source.url}#${source.pageIndex}#${JSON.stringify(source.rects)}#${
    source.pageKnown ? "" : (source.search ?? "")
  }`;
  const cached = cache.get(key);
  if (cached) return cached;
  const job = draw(source).catch((error) => {
    console.warn("ResearchGraph: page preview failed", error);
    lastError = String(error?.message ?? error);
    // 失败的结果不缓存，下次悬停再试。
    cache.delete(key);
    return null;
  });
  cache.set(key, job);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return job;
}

/**
 * 逐页取文字，找摘录所在的页；高亮框取摘录覆盖的那几块文字（一般是一行一块）。
 * 文字块的位置来自 pdf.js：transform 的最后两项是左下角，高度近似为字号。
 */
async function findQuote(
  pdf: any,
  quote: string,
): Promise<{ pageNumber: number; rects: number[][] } | null> {
  const last = Math.min(pdf.numPages, SEARCH_PAGE_LIMIT);
  for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const items = (content.items as any[]).filter((item) => typeof item.str === "string");
    const hit = locateInItems(
      items.map((item) => item.str),
      quote,
    );
    if (!hit) continue;
    const rects = items.slice(hit.first, hit.last + 1).map((item) => {
      const [, , c, d, x, y] = item.transform as number[];
      const height = item.height || Math.hypot(c!, d!) || 10;
      return [x!, y! - height * 0.2, x! + item.width, y! + height];
    });
    return { pageNumber, rects };
  }
  return null;
}

/** 读本机文件。先用 fetch，不行再用 XHR（chrome 页面对 file:// 的支持因版本而异）。 */
async function readBytes(url: string): Promise<Uint8Array> {
  try {
    const response = await fetch(url);
    if (response.ok || response.status === 0) return new Uint8Array(await response.arrayBuffer());
  } catch {
    // 换 XHR 再试。
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", url);
    request.responseType = "arraybuffer";
    request.onload = () => resolve(new Uint8Array(request.response as ArrayBuffer));
    request.onerror = () => reject(new Error(`cannot read ${url}`));
    request.send();
  });
}

async function draw(source: PageSource): Promise<string | null> {
  const pdfjs = await loadPdfJs();
  // pdf.js 自己用 XHR 读 file:// 地址会出错（withCredentials 不能在发送中设置），
  // 所以先把文件读成字节再交给它。
  const data = await readBytes(source.url);
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  const pdf = await task.promise;
  try {
    let pageNumber = Math.min(Math.max(source.pageIndex + 1, 1), pdf.numPages);
    let rects = source.rects;
    if (!source.pageKnown && source.search) {
      const found = await findQuote(pdf, source.search);
      if (found) {
        pageNumber = found.pageNumber;
        rects = found.rects;
      }
    }
    const page = await pdf.getPage(pageNumber);
    const ratio = window.devicePixelRatio || 1;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (PREVIEW_WIDTH * ratio) / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    // 新旧版本 pdf.js 的参数名不同，两个都给。
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    // 高亮：和 Zotero 阅读器一样的半透明黄色。
    context.fillStyle = "rgba(255, 212, 0, 0.4)";
    for (const rect of rects) {
      const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect) as number[];
      context.fillRect(
        Math.min(x1!, x2!),
        Math.min(y1!, y2!),
        Math.abs(x2! - x1!),
        Math.abs(y2! - y1!),
      );
    }
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    void pdf.destroy();
  }
}
