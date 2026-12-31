import { describe, expect, it } from "vitest";
import { resolveLanguage } from "../../src/domain/language";
import { parseSettings } from "../../src/domain/settings";
import { typeLabel } from "../../src/domain/nodeTypes";
import { relationLabel } from "../../src/domain/relationTypes";

describe("interface language", () => {
  it("follows Chinese Zotero locales and falls back to English for others", () => {
    for (const locale of ["zh-CN", "zh-TW", "zh_HK", "zh"]) expect(resolveLanguage("auto", locale)).toBe("zh-CN");
    for (const locale of ["en-US", "de-DE", "fr", ""]) expect(resolveLanguage("auto", locale)).toBe("en-US");
    expect(resolveLanguage("en-US", "zh-CN")).toBe("en-US");
    expect(resolveLanguage("zh-CN", "en-US")).toBe("zh-CN");
  });
  it("migrates old settings and rejects unsupported overrides", () => {
    expect(parseSettings(null).language).toBe("auto");
    expect(parseSettings('{"language":"fr"}').language).toBe("auto");
    expect(parseSettings('{"language":"en-US"}').language).toBe("en-US");
  });
  it("localizes defaults without overwriting user labels", () => {
    const settings = parseSettings(null);
    expect(typeLabel(settings, "Idea", () => "Idea")).toBe("Idea");
    expect(relationLabel(settings, "supports", () => "Supports")).toBe("Supports");
    settings.nodeTypes.labels.Idea = "我的想法";
    settings.relations.labels.supports = "我的依据";
    expect(typeLabel(settings, "Idea", () => "Idea")).toBe("我的想法");
    expect(relationLabel(settings, "supports", () => "Supports")).toBe("我的依据");
  });
});
