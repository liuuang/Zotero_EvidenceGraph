export const INTERFACE_LANGUAGES = ["auto", "zh-CN", "en-US"] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

/** Resolve only display language; never translate stored research or custom labels. */
export function resolveLanguage(language: InterfaceLanguage, hostLocale: string): "zh-CN" | "en-US" {
  if (language !== "auto") return language;
  return /^zh(?:[-_]|$)/i.test(hostLocale) ? "zh-CN" : "en-US";
}
