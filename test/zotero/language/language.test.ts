import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import { byTestId, click, frameDoc, frameWindow, openWorkbench, setValue, screenshot, waitTestId } from "../p1/_ui";
import { resolveLanguage } from "../../../src/domain/language";
import { t, localizedAttribute } from "../../../src/host/l10n";

describe("interface language switching", function () {
  this.timeout(60000);
  const pref = "extensions.zotero.researchgraph.ui.settings";
  let original: unknown;
  before(async () => {
    original = Z().Prefs.get(pref, true);
    await openWorkbench();
    if (!byTestId("settings-dialog")) await click("open-settings");
    await click("settings-tab-advanced");
    await click("settings-select-group-interface");
  });
  after(() => {
    if (original === undefined) Z().Prefs.clear(pref, true);
    else Z().Prefs.set(pref, original, true);
  });
  it("switches immediately, persists, follows Zotero and updates host menus", async () => {
    for (const [language, locale, label] of [["en-US", "en-US", "Interface language"], ["zh-CN", "zh-CN", "界面语言"], ["auto", resolveLanguage("auto", Z().locale), ""]]) {
      setValue(await waitTestId("interface-language"), language!);
      await waitFor(() => frameDoc().documentElement.lang === locale);
      if (language === "en-US") await screenshot("language-english");
      if (label) assert.include(byTestId("settings-interface-group").textContent, label);
      await waitFor(() => JSON.parse(Z().Prefs.get(pref, true) || "{}").language === language);
      assert.equal(t("node-type-Idea"), locale === "zh-CN" ? "想法" : "Idea");
      assert.equal(localizedAttribute("menu-open-workbench"), locale === "zh-CN" ? "打开 ResearchGraph" : "Open ResearchGraph");
    }
    assert.notInclude(byTestId("settings-dialog").textContent, "settings-language");
    setValue(await waitTestId("interface-language"), "en-US");
    await waitFor(() => JSON.parse(Z().Prefs.get(pref, true) || "{}").language === "en-US");
    const oldDocument = frameDoc();
    frameWindow().location.reload();
    await waitFor(() => frameDoc() !== oldDocument && frameDoc()?.querySelector(".rg-app"));
    assert.equal(frameDoc().documentElement.lang, "en-US");
    await click("open-settings");
    await click("settings-tab-advanced");
    await click("settings-select-group-interface");
    assert.equal(byTestId("interface-language").value, "en-US");
  });
});
