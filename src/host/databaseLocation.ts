import { config } from "../../package.json";
import { DatabaseLocationService, type DatabaseLocationChange } from "../services/DatabaseLocationService";
import { MIGRATIONS } from "../storage/migrations";
import { pickDatabaseLocation } from "./files";
import { t } from "./l10n";

const Z = () => Zotero as unknown as Record<string, any>;
const key = `${config.prefsPrefix}.databasePath`;
const pendingKey = `${config.prefsPrefix}.databaseLocationPending`;
const pref = (name: string) => Z().Prefs.get(name, true);

export function databasePath(): string {
  return String(pref(key) || PathUtils.join(Z().DataDirectory.dir, `${config.addonRef}.sqlite`));
}

export function pendingDatabaseLocation(): DatabaseLocationChange | null {
  try {
    const value = JSON.parse(String(pref(pendingKey) || "null"));
    return value && ["move", "select"].includes(value.mode) && typeof value.source === "string" && typeof value.target === "string" ? value : null;
  } catch { return null; }
}

/** 以只读连接验证，错误选择 Zotero 主库或其他 SQLite 文件时不写入它们。 */
async function validateDatabase(path: string): Promise<void> {
  if (!(await IOUtils.exists(path))) throw new Error(t("error-db-missing"));
  const { Sqlite } = ChromeUtils.importESModule("resource://gre/modules/Sqlite.sys.mjs") as any;
  const connection = await Sqlite.openConnection({ path, readOnly: true });
  try {
    const rows = await connection.execute("SELECT name FROM sqlite_master WHERE type='table'");
    const names = new Set(rows.map((row: any) => row.getResultByName("name")));
    const version = (await connection.execute("PRAGMA user_version"))[0].getResultByIndex(0);
    if (!["project", "node", "edge", "evidence", "evidence_link", "op_batch"].every(name => names.has(name)) || version < 1 || version > MIGRATIONS.length) {
      throw new Error(t("error-db-invalid"));
    }
    const check = await connection.execute("PRAGMA quick_check");
    if (check.length !== 1 || check[0].getResultByIndex(0) !== "ok") throw new Error(t("error-db-invalid"));
  } finally { await connection.close(); }
}

export const databaseLocation = new DatabaseLocationService({
  current: databasePath,
  pending: pendingDatabaseLocation,
  savePending: value => Z().Prefs.set(pendingKey, JSON.stringify(value), true),
  saveCurrent: path => Z().Prefs.set(key, path, true),
  exists: path => IOUtils.exists(path),
  validate: validateDatabase,
  copyClosed: async (source, target) => {
    if (!(await IOUtils.exists(source))) throw new Error(t("error-db-missing"));
    // 将 WAL 的最新内容归并回主文件，关闭连接后才复制；原数据库保持完整。
    const db = new (Z().DBConnection)(source);
    try {
      const rows = await db.queryAsync("PRAGMA wal_checkpoint(TRUNCATE)");
      if (rows?.[0]?.busy) throw new Error(t("error-db-busy"));
    } finally { await db.closeDatabase(true); }
    await IOUtils.copy(source, target, { noOverwrite: true });
  },
});

let choosing = false;
export async function chooseDatabaseLocation(mode: "move" | "select"): Promise<boolean> {
  if (choosing) return false;
  choosing = true;
  try {
    const path = await pickDatabaseLocation(mode);
    if (!path) return false;
    await databaseLocation.schedule(mode, path);
    return true;
  } finally { choosing = false; }
}
