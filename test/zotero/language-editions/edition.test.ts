import { assert } from "chai";
import { config } from "../../../package.json";
import { Z, waitFor, win } from "../_helpers";
import { byTestId, click, frameDoc, openWorkbench } from "../p1/_ui";

describe("packaged language edition", function () {
  this.timeout(30_000);

  it("keeps the workbench and native labels in the installed language", async function () {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs") as any;
    const addon = await AddonManager.getAddonByID(config.addonID);
    const response = await win().fetch(addon.getResourceURI("manifest.json").spec);
    const manifest = await response.json();
    const updateUrl = manifest.applications.zotero.update_url as string;
    const locale = /update-(zh-CN|en-US)\.json$/.exec(updateUrl)?.[1];
    if (!locale) return this.skip();

    const chinese = locale === "zh-CN";
    const pref = config.prefsPrefix + ".ui.settings";
    const saved = Z().Prefs.get(pref, true);
    Z().Prefs.set(pref, JSON.stringify({ language: chinese ? "en-US" : "zh-CN" }), true);
    try {
      await openWorkbench();
      await waitFor(() => frameDoc().documentElement.lang === locale);
      await click("open-settings");
      await click("settings-tab-advanced");
      await click("settings-select-group-interface");
      assert.notExists(byTestId("interface-language"));

      const Localization = (win() as any).Localization;
      const otherLocale = chinese ? "en-US" : "zh-CN";
      const localizer = new Localization(["researchgraph-addon.ftl"], true, undefined, [otherLocale]);
      assert.equal(
        localizer.formatValueSync("researchgraph-prefs-description"),
        chinese ? "在工作台设置 AI 连接、画布、类型和快捷键。" : "Configure AI, canvas, types and shortcuts in the workbench.",
      );
    } finally {
      if (saved === undefined) Z().Prefs.clear(pref, true);
      else Z().Prefs.set(pref, saved, true);
    }
  });
});
