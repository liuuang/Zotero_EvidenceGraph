import { config, version } from "../../package.json";
import {
  compareVersions,
  normalizeVersion,
  UPDATE_MANIFEST_URL,
  UPDATE_REPOSITORY,
} from "../domain/updates";
import { ValidationError } from "../domain/model";
import type { PluginUpdateCheck, PluginUpdateInstall } from "../shared/api";

/** 只接受公开更新清单中当前插件、当前发布仓库的安装包。 */
export class PluginUpdateService {
  private async automaticUpdateAddon() {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs") as { AddonManager: any };
    const addon = await AddonManager.getAddonByID(config.addonID);
    if (!addon) throw new ValidationError("error-update-install");
    return { addon, AddonManager };
  }

  async getAutomaticUpdates(): Promise<boolean> {
    const { addon, AddonManager } = await this.automaticUpdateAddon();
    const key = `${config.prefsPrefix}.automaticUpdates`;
    const saved = Zotero.Prefs.get(key, true);
    const enabled = typeof saved === "boolean" ? saved : addon.applyBackgroundUpdates !== AddonManager.AUTOUPDATE_DISABLE;
    addon.applyBackgroundUpdates = enabled ? AddonManager.AUTOUPDATE_ENABLE : AddonManager.AUTOUPDATE_DISABLE;
    Zotero.Prefs.set(key, enabled, true);
    return enabled;
  }

  async setAutomaticUpdates(enabled: boolean): Promise<boolean> {
    if (typeof enabled !== "boolean") throw new ValidationError("error-update-invalid");
    const { addon, AddonManager } = await this.automaticUpdateAddon();
    addon.applyBackgroundUpdates = enabled ? AddonManager.AUTOUPDATE_ENABLE : AddonManager.AUTOUPDATE_DISABLE;
    Zotero.Prefs.set(`${config.prefsPrefix}.automaticUpdates`, enabled, true);
    return enabled;
  }

  async check(): Promise<PluginUpdateCheck> {
    // 插件脚本作用域不提供完整的浏览器全局对象，使用 Zotero 主窗口的请求 API。
    const runtime = typeof Zotero === "undefined"
      ? globalThis
      : Zotero.getMainWindow() as unknown as typeof globalThis;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let response: Response;
    let manifest: unknown;
    try {
      const controller = new runtime.AbortController();
      timeout = runtime.setTimeout(() => controller.abort(), 15000);
      response = await runtime.fetch(UPDATE_MANIFEST_URL, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.ok) {
        try {
          manifest = await response.json();
        } catch {
          throw new ValidationError("error-update-invalid");
        }
      }
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      throw new ValidationError("error-update-check");
    } finally {
      if (timeout !== undefined) runtime.clearTimeout(timeout);
    }
    if (response.status === 404) {
      return {
        currentVersion: version,
        latestVersion: null,
        status: "no-release",
        updateAvailable: false,
        releaseUrl: `https://github.com/${UPDATE_REPOSITORY}/releases`,
        assetUrl: null,
        assetName: null,
        publishedAt: null,
        notes: "",
      };
    }
    if (!response.ok) throw new ValidationError("error-update-check", String(response.status));

    const data = manifest as {
      addons?: Record<string, { updates?: unknown }>;
    } | null;
    const updates = data?.addons?.[config.addonID]?.updates;
    if (!Array.isArray(updates) || !updates.length) {
      throw new ValidationError("error-update-invalid");
    }
    const releases = updates.map((row: unknown) => {
      const entry = row as { version?: unknown; update_link?: unknown } | null;
      const latestVersion = normalizeVersion(entry?.version);
      if (!latestVersion) throw new ValidationError("error-update-invalid");
      const assetName = "research-graph-for-zotero.xpi";
      const expectedUrl = `https://github.com/${UPDATE_REPOSITORY}/releases/download/v${latestVersion}/${assetName}`;
      if (entry?.update_link != null && entry.update_link !== expectedUrl) {
        throw new ValidationError("error-update-invalid");
      }
      return {
        latestVersion,
        asset: entry?.update_link ? { name: assetName, url: expectedUrl } : null,
      };
    });
    releases.sort((a, b) => compareVersions(b.latestVersion, a.latestVersion));
    const { latestVersion, asset } = releases[0]!;
    const status = !asset
      ? "no-asset"
      : compareVersions(latestVersion, version) > 0
        ? "available"
        : "current";
    return {
      currentVersion: version,
      latestVersion,
      status,
      updateAvailable: status === "available",
      releaseUrl: `https://github.com/${UPDATE_REPOSITORY}/releases/tag/v${latestVersion}`,
      assetUrl: asset?.url ?? null,
      assetName: asset?.name ?? null,
      publishedAt: null,
      notes: "",
    };
  }

  async install(): Promise<PluginUpdateInstall> {
    const update = await this.check();
    if (!update.updateAvailable || !update.latestVersion || !update.assetUrl) {
      throw new ValidationError(
        update.status === "no-release"
          ? "error-update-no-release"
          : update.status === "no-asset"
            ? "error-update-no-asset"
            : "error-update-current",
      );
    }
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    ) as {
      AddonManager: {
        getInstallForURL(
          url: string,
          options?: Record<string, unknown>,
        ): Promise<any | null>;
      };
    };
    const install = await AddonManager.getInstallForURL(update.assetUrl, {
      name: config.addonName,
      version: update.latestVersion,
    });
    if (!install) throw new ValidationError("error-update-install");
    await new Promise<void>((resolve, reject) => {
      const listener = {
        onInstallEnded() {
          install.removeListener(listener);
          resolve();
        },
        onInstallFailed(_install: unknown, error: unknown) {
          install.removeListener(listener);
          reject(new ValidationError("error-update-install", String(error)));
        },
        onInstallCancelled() {
          install.removeListener(listener);
          reject(new ValidationError("error-update-cancelled"));
        },
      };
      install.addListener(listener);
      void install.install();
    });
    return {
      version: update.latestVersion,
      restartRequired: true,
    };
  }
}
