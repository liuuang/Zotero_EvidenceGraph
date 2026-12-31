import type { RpcDeps } from "./rpc";
import { t } from "./l10n";

const Z = () => Zotero as unknown as Record<string, any>;

async function picker() {
  const window = Zotero.getMainWindow() as unknown as Record<string, any>;
  const { FilePicker } = window.ChromeUtils.importESModule(
    "chrome://zotero/content/modules/filePicker.mjs",
  );
  return { window, fp: new FilePicker() };
}

export const zoteroFiles: RpcDeps["files"] = {
  async pickSavePath(defaultName, extension = "json") {
    const { window, fp } = await picker();
    fp.init(window, t("export-dialog-title"), fp.modeSave);
    fp.appendFilter(extension.toUpperCase(), `*.${extension}`);
    fp.defaultString = defaultName;
    const result = await fp.show();
    return result === fp.returnOK || result === fp.returnReplace ? fp.file : null;
  },

  async pickOpenPath() {
    const { window, fp } = await picker();
    fp.init(window, t("import-dialog-title"), fp.modeOpen);
    fp.appendFilter("JSON", "*.json");
    const result = await fp.show();
    return result === fp.returnOK ? fp.file : null;
  },

  async write(path, text) {
    await Z().File.putContentsAsync(path, text);
  },

  async read(path) {
    return Z().File.getContentsAsync(path);
  },
};

/** 迁移选择目录；切换选择已有的插件数据库文件。 */
export async function pickDatabaseLocation(mode: "move" | "select"): Promise<string | null> {
  const { window, fp } = await picker();
  fp.init(window, t(mode === "move" ? "settings-db-move" : "settings-db-select"), mode === "move" ? fp.modeGetFolder : fp.modeOpen);
  if (mode === "select") fp.appendFilter("SQLite", "*.sqlite");
  if (await fp.show() !== fp.returnOK) return null;
  return mode === "move" ? PathUtils.join(fp.file, "researchgraph.sqlite") : fp.file;
}
