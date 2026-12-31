import { databasePath, databaseLocation, pendingDatabaseLocation, chooseDatabaseLocation } from "./databaseLocation";
import {
  EXAMPLE_PAPER_TITLE,
  exampleLinearLayout,
  exampleOps,
} from "../domain/example";
import { refreshSnapshots, papersInOps } from "./rpc";
import { config, version } from "../../package.json";
import { BackupService } from "../services/BackupService";
import { GraphRepository } from "../services/GraphRepository";
import { MutationService } from "../services/MutationService";
import { VersionService } from "../services/VersionService";
import { MIGRATIONS, runMigrations } from "../storage/migrations";
import { EntityStore } from "../storage/tables";
import { ZoteroSqlExecutor } from "../storage/ZoteroSqlExecutor";
import { ZoteroAdapterImpl } from "../zotero/ZoteroAdapterImpl";
import { watchDatabaseOpenNotice } from "./databaseNotice";
import { zoteroFiles } from "./files";
import { t } from "./l10n";
import { aiFolderPath, connectAi, disconnectAi, getAiStatus } from "./mcpServer";
import { createRpcHandlers } from "./rpc";
import { PluginUpdateService } from "./updateService";
import type { PendingAction } from "../shared/api";

export const DB_NAME = config.addonRef;

const Z = () => Zotero as unknown as Record<string, any>;

/** 全插件只保留一个数据库连接，停用时关闭（P0-S6）。 */
export async function createApp() {
  let databaseLocationError: string | undefined;
  try { await databaseLocation.applyAtStartup(); }
  catch (error) { databaseLocationError = String(error); Z().logError(error); }
  const activeDatabasePath = databasePath();
  // 自定义文件丢失时拒绝创建空库，防止误以为原数据被清空。
  if (activeDatabasePath !== PathUtils.join(Z().DataDirectory.dir, `${DB_NAME}.sqlite`) && !(await IOUtils.exists(activeDatabasePath))) {
    throw new Error(t("error-db-missing"));
  }
  const db = new (Z().DBConnection)(activeDatabasePath);
  const sql = new ZoteroSqlExecutor(db);
  const clearOpenNotice = watchDatabaseOpenNotice(db);
  try {
    await runMigrations(sql);
  } catch (error) {
    await sql.close().catch(() => undefined);
    throw error;
  } finally {
    clearOpenNotice();
  }

  const now = () => Date.now();
  const newId = () => Z().Utilities.randomString(16);
  const store = new EntityStore(sql);
  const mutation = new MutationService({ store, newId, now });
  const repository = new GraphRepository(store, now);
  const backup = new BackupService({ store, repository, mutation, newId, now });
  const adapter = new ZoteroAdapterImpl();
  const versions = new VersionService({ store, repository, mutation, now });
  const updates = new PluginUpdateService();
  await updates.getAutomaticUpdates().catch(error => Z().logError(error));

  let creatingExample: Promise<string> | null = null;
  const restoreExample = (): Promise<string> => {
    if (creatingExample) return creatingExample;
    creatingExample = (async () => {
      const paper = await adapter.ensureExamplePaper(EXAMPLE_PAPER_TITLE);
      const { projectId, ops } = exampleOps(newId, paper);
      await refreshSnapshots(adapter, repository, papersInOps(ops));
      await mutation.apply(ops, {
        projectId,
        origin: "human",
        reason: t("settings-dev-example-reason"),
      });
      // 默认示例本身就是线性布局标准：主线从左到右，论证和证据分居两侧。
      await repository.setLayout(projectId, exampleLinearLayout(ops));
      Z().Prefs.set(`${config.prefsPrefix}.exampleInitialized`, true, true);
      return projectId;
    })().finally(() => {
      creatingExample = null;
    });
    return creatingExample;
  };
  const pending: PendingAction[] = [];
  const handlers = createRpcHandlers({
    example: {
      restore: restoreExample,
      initialize: async () => {
        if (Z().Prefs.get(`${config.prefsPrefix}.exampleInitialized`, true)) return null;
        if (
          (await repository.listProjects()).length ||
          (await repository.listDeletedProjects()).length
        ) {
          Z().Prefs.set(`${config.prefsPrefix}.exampleInitialized`, true, true);
          return null;
        }
        return restoreExample();
      },
    },
    mutation,
    repository,
    backup,
    adapter,
    versions,
    files: zoteroFiles,
    takePendingAction: () => pending.shift() ?? null,
    uiState: {
      get: (key) => {
        if (key === "hostLocale") return Z().locale || "en-US";
        const value = Z().Prefs.get(`${config.prefsPrefix}.ui.${key}`, true);
        return typeof value === "string" ? value : null;
      },
      set: (key, value) => {
        if (key !== "hostLocale") Z().Prefs.set(`${config.prefsPrefix}.ui.${key}`, value, true);
      },
    },
    system: {
      databaseLocation: chooseDatabaseLocation,
      cancelDatabaseLocation: () => databaseLocation.cancel(),
      aiStatus: getAiStatus,
      connectAi: async () => {
        await connectAi();
      },
      disconnectAi,
      reveal: (folder) =>
        Z()
          .File.pathToFile(folder === "ai" ? aiFolderPath() : PathUtils.parent(activeDatabasePath))
          .reveal(),
      devInfo: () => ({
        pluginVersion: version,
        zoteroVersion: String(Z().version),
        port: Z().Server.port ?? null,
        dataDir: Z().DataDirectory.dir,
        databasePath: activeDatabasePath,
        pendingDatabase: pendingDatabaseLocation(),
        databaseLocationError,
        schemaVersion: MIGRATIONS.length,
      }),
      userName: () => {
        const users = Z().Users;
        return String(users?.getCurrentName?.() || users?.getCurrentUsername?.() || "");
      },
      updates,
    },
    notify: (messageId, args) => {
      const progress = new (Z().ProgressWindow)({ closeOnClick: true });
      progress.changeHeadline("ResearchGraph");
      progress.addDescription(t(messageId, args));
      progress.show();
      progress.startCloseTimer(6000);
    },
  });

  return {
    sql,
    store,
    mutation,
    repository,
    backup,
    adapter,
    versions,
    newId,
    handlers,
    pushAction: (action: PendingAction) => pending.push(action),
    close: () => sql.close(),
  };
}

export type App = Awaited<ReturnType<typeof createApp>>;
