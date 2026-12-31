const Z = () => Zotero as unknown as Record<string, any>;

/**
 * 上次没有正常退出时，Zotero 打开数据库会先做完整性检查，并显示“正在检查数据库完整性…”，
 * 同时把 Zotero 置为锁定状态。检查通过后 Zotero 不会清除这个提示：它只靠主数据库的启动流程
 * 统一清除，插件自己的数据库在这之后打开，提示就会一直挡在主界面上（见 Zotero 的 db.js）。
 *
 * 这里记下打开数据库期间显示过的提示，打开后恢复到显示之前的状态。如果 Zotero 当时正在做
 * 别的事，restoreZoteroPaneProgressMeter 会保留那边的状态。
 *
 * _showProgressText 是 Zotero 的内部方法。以后如果没有了，这里什么也不做，不影响打开数据库。
 * 返回的函数在数据库打开后调用。
 */
export function watchDatabaseOpenNotice(db: Record<string, any>): () => void {
  const show = db._showProgressText;
  if (typeof show !== "function") return () => undefined;

  const tokens: unknown[] = [];
  db._showProgressText = function (this: unknown, ...args: unknown[]) {
    const token = show.apply(this, args);
    tokens.push(token);
    return token;
  };

  return () => {
    delete db._showProgressText;
    for (const token of tokens.reverse()) Z().restoreZoteroPaneProgressMeter?.(token);
  };
}
