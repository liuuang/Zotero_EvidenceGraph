import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SRC_DIR = fileURLToPath(new URL("../src/", import.meta.url));
const LOCALES = {
  zh: new URL("../addon/locale/zh-CN/addon.ftl", import.meta.url),
  en: new URL("../addon/locale/en-US/addon.ftl", import.meta.url),
};

async function sourceFiles(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...(await sourceFiles(path)));
    else if (/\.(ts|tsx)$/.test(entry.name)) result.push(path);
  }
  return result;
}

function keysOf(text) {
  return new Set(
    [...text.matchAll(/^([A-Za-z][A-Za-z0-9_-]*)\s*=/gm)].map((match) => match[1]),
  );
}

const [zhText, enText, files] = await Promise.all([
  readFile(LOCALES.zh, "utf8"),
  readFile(LOCALES.en, "utf8"),
  sourceFiles(SRC_DIR),
]);
const zh = keysOf(zhText);
const en = keysOf(enText);
const sources = await Promise.all(
  files.map(async (path) => ({
    path,
    text: await readFile(path, "utf8"),
  })),
);
const used = new Set();
const dynamicPrefixes = new Set();
let dynamicCalls = 0;
for (const source of sources) {
  for (const match of source.text.matchAll(
    /\bt\(\s*(["'])([A-Za-z][A-Za-z0-9_-]*)\1/g,
  )) {
    used.add(match[2]);
  }
  for (const match of source.text.matchAll(
    /\bt\(\s*`([A-Za-z][A-Za-z0-9_-]*)\$\{/g,
  )) {
    dynamicPrefixes.add(match[1]);
  }
  for (const match of source.text.matchAll(/\bt\(\s*(?!["'`])/g)) {
    dynamicCalls++;
    const line = source.text.slice(0, match.index).split("\n").length;
    console.warn(
      `动态文案键待人工确认：${relative(ROOT, source.path)}:${line}`,
    );
  }
}

const missingZh = [...used].filter((key) => !zh.has(key)).sort();
const missingEn = [...used].filter((key) => !en.has(key)).sort();
const onlyZh = [...zh].filter((key) => !en.has(key)).sort();
const onlyEn = [...en].filter((key) => !zh.has(key)).sort();
const referenced = (key) =>
  sources.some(
    (source) =>
      source.text.includes(`"${key}"`) ||
      source.text.includes(`'${key}'`) ||
      source.text.includes(`\`${key}\``),
  );
const potentiallyUnused = [...zh]
  .filter(
    (key) =>
      !used.has(key) &&
      !referenced(key) &&
      ![...dynamicPrefixes].some((prefix) => key.startsWith(prefix)),
  )
  .sort();

const sections = [
  ["缺少中文键", missingZh],
  ["缺少英文键", missingEn],
  ["仅中文文件存在", onlyZh],
  ["仅英文文件存在", onlyEn],
  ["可能未使用的键", potentiallyUnused],
];
for (const [title, values] of sections) {
  console.log(`${title}: ${values.length}`);
  if (values.length) console.log(values.map((key) => `  ${key}`).join("\n"));
}
console.log(`动态前缀: ${[...dynamicPrefixes].sort().join(", ") || "无"}`);
console.log(`需人工确认的变量文案调用: ${dynamicCalls}`);

if (missingZh.length || missingEn.length || onlyZh.length || onlyEn.length) {
  process.exitCode = 1;
}
