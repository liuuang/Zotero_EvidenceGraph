/**
 * 在 PDF 一页的文字块里找一段摘录，用于没有页码的证据：找到它在哪一页、落在哪几块文字上。
 * 只做宽松匹配：忽略空白，全角和半角标点视为相同，英文不分大小写。
 */

const FULL_TO_HALF: Record<string, string> = {
  "，": ",",
  "；": ";",
  "：": ":",
  "（": "(",
  "）": ")",
  "！": "!",
  "？": "?",
  "“": '"',
  "”": '"',
  "‘": "'",
  "’": "'",
  "、": ",",
};

export function normalizeForSearch(text: string): string {
  let out = "";
  // NFKC：PDF 抽出的字常是“兼容汉字”（比如“理”抽成 U+F9E4），和输入的常用字编码不同但是同一个字。
  for (const char of text.normalize("NFKC").toLowerCase()) {
    if (/\s/.test(char)) continue;
    out += FULL_TO_HALF[char] ?? char;
  }
  return out;
}

/** 用摘录开头多少个字去找起点。整段去找时，跨页或抽取有差异就找不到。 */
const HEAD_LENGTH = 24;

/**
 * 摘录在这些文字块里的位置：起止块的序号（含）。找不到时返回 null。
 * 摘录可能延续到下一页，这时只返回本页上的部分。
 */
export function locateInItems(
  items: readonly string[],
  quote: string,
): { first: number; last: number } | null {
  const needle = normalizeForSearch(quote);
  if (needle.length < 4) return null;
  let text = "";
  const owner: number[] = [];
  items.forEach((item, index) => {
    const normalized = normalizeForSearch(item);
    text += normalized;
    for (let i = 0; i < normalized.length; i++) owner.push(index);
  });
  const start = text.indexOf(needle.slice(0, HEAD_LENGTH));
  if (start < 0) return null;
  const end = Math.min(start + needle.length, text.length) - 1;
  return { first: owner[start]!, last: owner[end]! };
}
