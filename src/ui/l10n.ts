import { resolveLanguage, type InterfaceLanguage } from "../domain/language";

type Localizer = {
  formatValueSync(id: string, args?: Record<string, unknown>): string | null;
};
declare global {
  var Localization: new (resources: string[], sync: boolean, registry?: unknown, locales?: string[]) => Localizer;
}
let localizer: Localizer | null = null;
let hostLocale = navigator.language;
let locale = resolveLanguage("auto", hostLocale);

export function configureLanguage(language: InterfaceLanguage, zoteroLocale?: string): void {
  if (zoteroLocale) hostLocale = zoteroLocale;
  const next = resolveLanguage(language, hostLocale);
  if (next !== locale) localizer = null;
  locale = next;
  document.documentElement.lang = locale;
}
export const currentLanguage = () => locale;

export function t(id: string, args?: Record<string, unknown>): string {
  localizer ??= new Localization(["researchgraph-addon.ftl"], true, undefined, [locale, ...(locale === "en-US" ? [] : ["en-US"])]);
  return localizer.formatValueSync(`researchgraph-${id}`, args) ?? id;
}
