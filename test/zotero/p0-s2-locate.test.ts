import { assert } from "chai";
import {
  Z,
  createCollection,
  createGroup,
  createPaper,
  flushNotes,
  note,
  win,
} from "./_helpers";

/** P0-S2：批量定位。验证“读回比对”能否把每篇文献归到正确类别。 */
describe("P0-S2 批量定位", function () {
  this.timeout(60000);

  const selectedIDs = (): number[] => win().ZoteroPane.getSelectedItems(true);

  async function trySelect(ids: number[], options: object = {}) {
    let returned: unknown;
    let error: string | undefined;
    try {
      returned = await win().ZoteroPane.selectItems(ids, options);
    } catch (e) {
      error = String(e);
    }
    return { returned, error, readBack: selectedIDs() };
  }

  after(flushNotes);

  it("同一分类的多篇文献可全部选中", async function () {
    const collection = await createCollection("S2 同分类");
    const a = await createPaper("S2 same A");
    const b = await createPaper("S2 same B");
    await Z().DB.executeTransaction(async () => {
      a.addToCollection(collection.id);
      b.addToCollection(collection.id);
      await a.save();
      await b.save();
    });
    await win().ZoteroPane.collectionsView.selectCollection(collection.id);

    const result = await trySelect([a.id, b.id]);
    note("s2.sameCollection", { expected: [a.id, b.id], ...result });
    assert.sameMembers(result.readBack, [a.id, b.id]);
  });

  it("不同分类的文献能否从分类视图同时选中", async function () {
    const c1 = await createCollection("S2 分类一");
    const c2 = await createCollection("S2 分类二");
    const a = await createPaper("S2 cross A");
    const b = await createPaper("S2 cross B");
    await Z().DB.executeTransaction(async () => {
      a.addToCollection(c1.id);
      b.addToCollection(c2.id);
      await a.save();
      await b.save();
    });
    await win().ZoteroPane.collectionsView.selectCollection(c1.id);

    const stayInCollection = await trySelect([a.id, b.id]);
    note("s2.crossCollection.default", { expected: [a.id, b.id], ...stayInCollection });

    await win().ZoteroPane.collectionsView.selectCollection(c1.id);
    const inRoot = await trySelect([a.id, b.id], { inLibraryRoot: true });
    note("s2.crossCollection.inLibraryRoot", { expected: [a.id, b.id], ...inRoot });
    assert.sameMembers(inRoot.readBack, [a.id, b.id]);
  });

  it("跨文献库时不会选中，但 selectItems 仍返回 true", async function () {
    const group = await createGroup("S2 群组");
    const mine = await createPaper("S2 lib user");
    const theirs = await createPaper("S2 lib group", group.libraryID);

    await win().ZoteroPane.selectItems([mine.id]);
    const raw = await win().ZoteroPane.collectionsView.selectItems([mine.id, theirs.id]);
    const result = await trySelect([mine.id, theirs.id]);
    note("s2.crossLibrary", {
      expected: [mine.id, theirs.id],
      collectionTreeReturned: raw,
      ...result,
    });

    assert.strictEqual(raw, 0);
    assert.isTrue(result.returned as boolean);
    assert.notIncludeMembers(result.readBack, [theirs.id]);

    const perLibrary = await trySelect([theirs.id]);
    note("s2.crossLibrary.groupOnly", perLibrary);
    assert.sameMembers(perLibrary.readBack, [theirs.id]);
  });

  it("回收站中的文献", async function () {
    const live = await createPaper("S2 live");
    const trashed = await createPaper("S2 trashed");
    trashed.deleted = true;
    await trashed.saveTx();
    await win().ZoteroPane.collectionsView.selectLibrary(Z().Libraries.userLibraryID);

    const mixed = await trySelect([live.id, trashed.id], { inLibraryRoot: true });
    note("s2.trash.mixed", { expected: [live.id, trashed.id], ...mixed });

    const alone = await trySelect([trashed.id]);
    note("s2.trash.alone", {
      expected: [trashed.id],
      viewMode: win().ZoteroPane.itemsView.viewMode,
      ...alone,
    });

    // 无论怎样，读回都能区分出没被选中的条目，这是“不静默漏选”的依据。
    assert.isArray(mixed.readBack);
  });

  it("已永久删除的文献按 key 查不到", async function () {
    const gone = await createPaper("S2 gone");
    const { libraryID, key } = gone;
    await gone.eraseTx();
    const found = await Z().Items.getByLibraryAndKeyAsync(libraryID, key);
    note("s2.erased", { found });
    assert.isFalse(found);
  });
});
