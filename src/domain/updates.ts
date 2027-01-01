import { editionLocale } from "./language";

/** 公开 Release 中的 Zotero 更新清单是版本信息来源，不使用 GitHub API。 */
export const UPDATE_REPOSITORY = "liuuang/Zotero_EvidenceGraph";
const editionSuffix = editionLocale ? `-${editionLocale}` : "";
export const UPDATE_ASSET_NAME = `research-graph-for-zotero${editionSuffix}.xpi`;
export const UPDATE_MANIFEST_URL =
  `https://github.com/${UPDATE_REPOSITORY}/releases/download/release/update${editionSuffix}.json`;

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

/** 去掉 v 前缀，只接受数字版本或带后缀的预发布版本。 */
export function normalizeVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const version = value.trim().replace(/^v/i, "");
  return /^\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?$/.test(version) ? version : null;
}

/** 返回值大于 0 表示 a 比 b 新。 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core, prerelease = ""] = value.split("-", 2);
    const numbers = core!.split(".").map((part) => Number(part));
    while (numbers.length < 4) numbers.push(0);
    return { numbers, prerelease };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < left.numbers.length; index++) {
    const diff = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0);
    if (diff) return diff;
  }
  if (!left.prerelease && right.prerelease) return 1;
  if (left.prerelease && !right.prerelease) return -1;
  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const l = leftParts[index];
    const r = rightParts[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const ln = /^\d+$/.test(l) ? Number(l) : null;
    const rn = /^\d+$/.test(r) ? Number(r) : null;
    if (ln !== null && rn !== null && ln !== rn) return ln - rn;
    if (ln === null && rn !== null) return 1;
    if (ln !== null && rn === null) return -1;
    const text = l.localeCompare(r);
    if (text) return text;
  }
  return 0;
}

/** Release 可能同时带源码包；只把 XPI 当作插件安装包。 */
export function selectXpiAsset(value: unknown): ReleaseAsset | null {
  if (!Array.isArray(value)) return null;
  const assets = value.flatMap((item): ReleaseAsset[] => {
    const row = item as { name?: unknown; browser_download_url?: unknown; size?: unknown };
    if (
      typeof row.name !== "string" ||
      typeof row.browser_download_url !== "string" ||
      !row.browser_download_url.startsWith("https://github.com/")
    ) {
      return [];
    }
    return [{
      name: row.name,
      url: row.browser_download_url,
      size: typeof row.size === "number" ? row.size : 0,
    }];
  });
  return (
    assets.find((asset) => asset.name === "research-graph-for-zotero.xpi") ??
    assets.find((asset) => asset.name.toLowerCase().endsWith(".xpi")) ??
    null
  );
}
