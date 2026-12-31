import { assert } from "chai";
import { watchDatabaseOpenNotice } from "../../../src/host/databaseNotice";
import { Z } from "../_helpers";

/* 上次没有正常退出后，打开插件数据库不能让“正在检查数据库完整性…”一直挡在主界面上。 */

describe("异常退出后打开数据库", function () {
  this.timeout(30000);

  const name = `rg-unclean-${Date.now()}`;
  const io = () => (globalThis as any).IOUtils;

  /** 非空的 -wal 文件就是 Zotero 判断“上次没有正常退出”的依据。内容无效时 SQLite 会忽略它。 */
  const openAfterUncleanExit = async (watch: boolean) => {
    const seed = new (Z().DBConnection)(name);
    await seed.queryAsync("CREATE TABLE IF NOT EXISTS t (v TEXT)");
    const path = seed._dbPath;
    await seed.closeDatabase(true);
    await io().write(`${path}-wal`, new Uint8Array(32).fill(7));

    const db = new (Z().DBConnection)(name);
    const finish = watch ? watchDatabaseOpenNotice(db) : () => undefined;
    try {
      await db.queryAsync("SELECT 1");
    } finally {
      finish();
    }
    return { db, path };
  };

  const label = () =>
    Z().getMainWindow().document.getElementById("zotero-pane-progress-label");

  afterEach(function () {
    Z().hideZoteroPaneOverlays();
  });

  after(async function () {
    const base = PathUtils.join(Z().DataDirectory.dir, `${name}.sqlite`);
    for (const suffix of ["", "-wal", "-shm", ".bak", "-journal"]) {
      await io().remove(`${base}${suffix}`, { ignoreAbsent: true });
    }
  });

  it("对照：不处理时提示留在界面上，Zotero 保持锁定", async function () {
    assert.isFalse(Z().locked);
    const { db } = await openAfterUncleanExit(false);
    assert.isTrue(Z().locked);
    assert.isFalse(label().hidden);
    await db.closeDatabase(true);
  });

  it("打开后提示被清除，Zotero 不再锁定", async function () {
    assert.isFalse(Z().locked);
    const { db } = await openAfterUncleanExit(true);
    assert.isFalse(Z().locked);
    assert.deepEqual(await db.queryAsync("SELECT 1 AS v").then((r: any[]) => r.length), 1);
    assert.isUndefined(Object.getOwnPropertyDescriptor(db, "_showProgressText"));
    await db.closeDatabase(true);
  });

  it("Zotero 本来就在忙时，不抢先解锁", async function () {
    const busy = Z().showZoteroPaneProgressMeter("别的操作");
    const { db } = await openAfterUncleanExit(true);
    assert.isTrue(Z().locked);
    assert.equal(label().value, "别的操作");
    Z().restoreZoteroPaneProgressMeter(busy);
    assert.isFalse(Z().locked);
    await db.closeDatabase(true);
  });
});
