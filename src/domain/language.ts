declare const __editionLocale__: "zh-CN" | "en-US" | null;

export const editionLocale = typeof __editionLocale__ === "undefined" ? null : __editionLocale__;

export const INTERFACE_LANGUAGES = ["auto", "zh-CN", "en-US"] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

/** Resolve only display language; never translate stored research or custom labels. */
export function resolveLanguage(language: InterfaceLanguage, hostLocale: string): "zh-CN" | "en-US" {
  if (editionLocale) return editionLocale;
  if (language !== "auto") return language;
  return /^zh(?:[-_]|$)/i.test(hostLocale) ? "zh-CN" : "en-US";
}
