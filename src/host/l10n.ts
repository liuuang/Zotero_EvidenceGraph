import { config } from "../../package.json";
import { parseSettings } from "../domain/settings";
import { resolveLanguage } from "../domain/language";

type Localizer = {
  formatValueSync(id: string, args?: Record<string, unknown>): string | null;
  formatMessagesSync(keys: { id: string }[]): { attributes?: { name: string; value: string }[] }[];
};
let localizer: Localizer | null = null;
let activeLocale = "";
function getLocalizer(): Localizer {
  const raw = Zotero.Prefs.get(`${config.prefsPrefix}.ui.settings`, true);
  const language = parseSettings(typeof raw === "string" ? raw : null).language;
  const locale = resolveLanguage(language, (Zotero as any).locale || "en-US");
  if (!localizer || activeLocale !== locale) {
    const window = Zotero.getMainWindow() as unknown as {
      Localization: new (resources: string[], sync: boolean, registry?: unknown, locales?: string[]) => Localizer;
    };
    localizer = new window.Localization([`${config.addonRef}-addon.ftl`], true, undefined, [locale, ...(locale === "en-US" ? [] : ["en-US"])]);
    activeLocale = locale;
  }
  return localizer;
}
export function t(id: string, args?: Record<string, unknown>): string {
  return getLocalizer().formatValueSync(`${config.addonRef}-${id}`, args) ?? id;
}
export function localizedAttribute(id: string, attribute = "label"): string {
  return getLocalizer().formatMessagesSync([{ id: `${config.addonRef}-${id}` }])[0]?.attributes?.find(a => a.name === attribute)?.value ?? id;
}
export function resetLocalizer(): void { localizer = null; }
