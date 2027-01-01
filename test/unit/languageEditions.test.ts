import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../../package.json";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("language editions", () => {
  it.each([
    ["zh-CN", "en-US"],
    ["en-US", "zh-CN"],
  ] as const)("locks %s to its own update channel", async (locale, other) => {
    vi.stubGlobal("__editionLocale__", locale);
    const { resolveLanguage } = await import("../../src/domain/language");
    const { UPDATE_MANIFEST_URL, UPDATE_REPOSITORY } = await import("../../src/domain/updates");
    const { PluginUpdateService } = await import("../../src/host/updateService");
    const version = "99.0.0";
    const asset = (lang: string) =>
      `https://github.com/${UPDATE_REPOSITORY}/releases/download/v${version}/research-graph-for-zotero-${lang}.xpi`;
    let updateLink = asset(locale);
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        addons: { [config.addonID]: { updates: [{ version, update_link: updateLink }] } },
      }),
    }));
    vi.stubGlobal("fetch", fetcher);

    expect(resolveLanguage(other, other)).toBe(locale);
    expect(UPDATE_MANIFEST_URL).toMatch(`/release/update-${locale}.json`);
    expect(await new PluginUpdateService().check()).toMatchObject({ assetUrl: asset(locale) });
    expect(fetcher).toHaveBeenCalledWith(UPDATE_MANIFEST_URL, expect.anything());

    updateLink = asset(other);
    await expect(new PluginUpdateService().check()).rejects.toThrow("error-update-invalid");
  });
});
