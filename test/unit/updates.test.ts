import { describe, expect, it } from "vitest";
import {
  compareVersions,
  normalizeVersion,
  selectXpiAsset,
} from "../../src/domain/updates";

describe("插件更新", () => {
  it("接受 v 前缀和预发布版本，拒绝不完整版本", () => {
    expect(normalizeVersion("v1.2.3")).toBe("1.2.3");
    expect(normalizeVersion("1.2.3-beta.1")).toBe("1.2.3-beta.1");
    expect(normalizeVersion("latest")).toBeNull();
  });

  it("按数字而不是字符串比较版本", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0-beta.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });

  it("只从 GitHub Release 中选择 XPI", () => {
    expect(
      selectXpiAsset([
        {
          name: "source.zip",
          browser_download_url: "https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/v1/source.zip",
        },
        {
          name: "research-graph-for-zotero.xpi",
          browser_download_url: "https://github.com/liuuang/Zotero_EvidenceGraph/releases/download/v1/research-graph-for-zotero.xpi",
          size: 100,
        },
      ]),
    ).toMatchObject({ name: "research-graph-for-zotero.xpi", size: 100 });
    expect(
      selectXpiAsset([
        {
          name: "bad.xpi",
          browser_download_url: "https://example.com/bad.xpi",
        },
      ]),
    ).toBeNull();
  });
});
