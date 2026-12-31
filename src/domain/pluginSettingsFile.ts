import { FEATURES, featureOn, setFeature } from "./features";
import { installPlugin, sanitizeManifest } from "./plugins";
import { sanitizeSettings, type WorkbenchSettings } from "./settings";
import { ValidationError } from "./model";
const FORMAT = "researchgraph-plugin-settings";

/** 插件页方案只含插件配置与外部清单，不携带研究数据。 */
export function exportPluginSettings(settings: WorkbenchSettings) {
  return {
    format: FORMAT,
    version: 1,
    plugins: settings.plugins,
    enabled: Object.fromEntries(
      [...FEATURES.map((f) => f.id), ...settings.plugins.map((p) => p.id)].map((id) => [
        id,
        featureOn(settings, id),
      ]),
    ),
    options: {
      rootAutoCreate: settings.rootAutoCreate,
      rootType: settings.rootType,
      hierarchyRelation: settings.hierarchyRelation,
    },
  };
}
/** 先完整校验、合并，成功后由宿主一次保存。 */
export function importPluginSettings(
  settings: WorkbenchSettings,
  data: unknown,
): WorkbenchSettings {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new ValidationError("error-plugin-file");
  const file = data as ReturnType<typeof exportPluginSettings>;
  if (
    file.format !== FORMAT ||
    file.version !== 1 ||
    !Array.isArray(file.plugins) ||
    file.plugins.length > 30 ||
    !file.enabled ||
    typeof file.enabled !== "object" ||
    Array.isArray(file.enabled)
  )
    throw new ValidationError("error-plugin-file");
  let next = settings;
  const ids = new Set<string>();
  for (const entry of file.plugins) {
    const manifest = sanitizeManifest(entry);
    if (!manifest || ids.has(manifest.id)) throw new ValidationError("error-plugin-file");
    ids.add(manifest.id);
    const result = installPlugin(next, manifest);
    if (!result.ok)
      throw new ValidationError(
        `error-plugin-${result.error}`,
        result.detail ?? manifest.id,
      );
    next = result.settings;
  }
  const known = new Set([
    ...FEATURES.map((f) => f.id),
    ...next.plugins.map((p) => p.id),
    "evidence",
  ]);
  for (const [id, on] of Object.entries(file.enabled)) {
    if (!known.has(id) || typeof on !== "boolean")
      throw new ValidationError("error-plugin-file");
    next = setFeature(next, id, on);
  }
  if (file.options) {
    const options = file.options;
    if (
      typeof options !== "object" ||
      Array.isArray(options) ||
      typeof options.rootAutoCreate !== "boolean" ||
      typeof options.rootType !== "string" ||
      typeof options.hierarchyRelation !== "string"
    )
      throw new ValidationError("error-plugin-file");
    const cleaned = sanitizeSettings({
      ...next,
      rootAutoCreate: options.rootAutoCreate,
      rootType: options.rootType,
      hierarchyRelation: options.hierarchyRelation,
    });
    next = {
      ...next,
      rootAutoCreate: cleaned.rootAutoCreate,
      rootType: cleaned.rootType,
      hierarchyRelation: cleaned.hierarchyRelation,
    };
  }
  return next;
}
export const isPluginSettingsFile = (data: unknown): boolean =>
  !!data && typeof data === "object" && (data as { format?: unknown }).format === FORMAT;
