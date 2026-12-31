import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NODE_STATUSES, ENTITY_NAMES } from "../../src/domain/model";
import { SOURCE_STATUSES } from "../../src/domain/source";
import { NODE_TYPES, RELATION_TYPES, REVIEW_STATUSES } from "../../src/domain/vocabulary";

const keysOf = (locale: string) =>
  new Set(
    readFileSync(`addon/locale/${locale}/addon.ftl`, "utf8")
      .split(/\r?\n/)
      .flatMap((line) => line.match(/^([a-zA-Z][\w-]*) =/)?.[1] ?? []),
  );

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("文案", () => {
  const zh = keysOf("zh-CN");
  const en = keysOf("en-US");

  it("中英文的键完全一致", () => {
    expect([...zh].sort()).toEqual([...en].sort());
  });

  it("代码里用到的键都存在", () => {
    const missing: string[] = [];
    for (const file of sourceFiles("src")) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\bt\(\s*"([\w-]+)"/g)) {
        if (!zh.has(match[1]!)) missing.push(`${file}: ${match[1]}`);
      }
      for (const match of text.matchAll(/ValidationError\(\s*"([\w-]+)"/g)) {
        if (!zh.has(match[1]!)) missing.push(`${file}: ${match[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("词汇表的每个值都有文案", () => {
    const expected = [
      ...NODE_TYPES.map((v) => `node-type-${v}`),
      ...RELATION_TYPES.map((v) => `relation-${v}`),
      ...REVIEW_STATUSES.map((v) => `review-${v}`),
      ...NODE_STATUSES.map((v) => `status-${v}`),
      ...SOURCE_STATUSES.map((v) => `source-status-${v}`),
      ...ENTITY_NAMES.map((v) => `entity-${v}`),
    ];
    expect(expected.filter((key) => !zh.has(key))).toEqual([]);
  });
});
