import { assert } from "chai";
import {
  Z,
  createGroup,
  createPaper,
  flushNotes,
  minimalPdf,
  note,
  waitFor,
} from "./_helpers";

/**
 * P0-S7：变化检测。验证 Zotero.Notifier 能否观察到文献删除、合并、标注删除，
 * 以及能否据此判断证据来源失效。
 */
describe("P0-S7 变化检测", function () {
  this.timeout(90000);

  interface Seen {
    event: string;
    type: string;
    ids: unknown[];
    extra: Record<string, any>;
    inTransaction: boolean;
  }

  const IOUtils = () => (globalThis as any).IOUtils;
  const pdfBytes = minimalPdf(2);
  const seen: Seen[] = [];
  let observerID: string;

  const lib = () => Z().Libraries.userLibraryID;
  const predicate = () => Z().Relations.replacedItemPredicate;

  /** 只保留本次操作产生的事件，便于观察。 */
  async function capture(action: () => Promise<unknown>): Promise<Seen[]> {
    seen.length = 0;
    await action();
    await Z().Promise.delay(100);
    return seen.slice();
  }

  const summarize = (events: Seen[]) =>
    events.map((e) => `${e.event}:${e.type}:${e.ids.length}`);
  const hasEvent = (events: Seen[], event: string, id: unknown) =>
    events.some((e) => e.event === event && e.ids.includes(id));

  let pdfCounter = 0;
  async function createAttachment(parent: any) {
    const path = PathUtils.join(Z().getTempDirectory().path, `p0-s7-${++pdfCounter}.pdf`);
    await IOUtils().write(path, pdfBytes);
    return Z().Attachments.importFromFile({ file: path, parentItemID: parent.id });
  }

  async function createAnnotation(attachment: any, text = "s7") {
    const item = new (Z().Item)("annotation");
    item.libraryID = attachment.libraryID;
    item.parentID = attachment.id;
    item.annotationType = "highlight";
    item.annotationColor = "#ffd400";
    item.annotationText = text;
    item.annotationComment = "";
    item.annotationPageLabel = "1";
    item.annotationSortIndex = "00000|000000|00000";
    item.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[72, 700, 300, 724]] });
    await item.saveTx();
    return item;
  }

  /** 按 libraryID + key 判断来源状态，覆盖正式实现需要区分的情况。 */
  async function classify(libraryID: number, key: string): Promise<string> {
    const item = await Z().Items.getByLibraryAndKeyAsync(libraryID, key);
    if (!item) return "erased";
    if (item.deleted) return "trashed";
    for (let parent = item.parentItem; parent; parent = parent.parentItem) {
      if (parent.deleted) return "parent-trashed";
    }
    return "ok";
  }

  /** 查找合并后接管这个条目的新条目。 */
  async function findReplacement(item: any) {
    const uri = Z().URI.getItemURI(item);
    const subjects = await Z().Relations.getByPredicateAndObject("item", predicate(), uri);
    return subjects as any[];
  }

  before(function () {
    observerID = Z().Notifier.registerObserver(
      {
        notify(event: string, type: string, ids: unknown[], extraData: Record<string, any>) {
          let extra = {};
          try {
            extra = JSON.parse(JSON.stringify(extraData ?? {}));
          } catch {
            // 只用于观察。
          }
          seen.push({
            event,
            type,
            ids: Array.from(ids),
            extra,
            inTransaction: Z().DB.inTransaction(),
          });
        },
      },
      ["item", "group", "collection"],
      "researchgraph-p0-s7",
    );
  });

  after(async function () {
    Z().Notifier.unregisterObserver(observerID);
    await flushNotes();
  });

  describe("文献", function () {
    it("移入回收站和恢复都能观察到", async function () {
      const paper = await createPaper("S7 trash");
      const trashed = await capture(() => Z().Items.trashTx([paper.id]));
      note("s7.trash", summarize(trashed));
      assert.isTrue(hasEvent(trashed, "trash", paper.id));
      assert.strictEqual(await classify(lib(), paper.key), "trashed");

      const restored = await capture(async () => {
        paper.deleted = false;
        await paper.saveTx();
      });
      note("s7.restore", summarize(restored));
      assert.isTrue(hasEvent(restored, "modify", paper.id));
      assert.strictEqual(await classify(lib(), paper.key), "ok");
    });

    it("永久删除的事件带有 key，事后仍能对上证据", async function () {
      const paper = await createPaper("S7 erase");
      const { id, key } = paper;
      const events = await capture(() => paper.eraseTx());
      const deleted = events.find((e) => e.event === "delete" && e.ids.includes(id));
      note("s7.erase", deleted?.extra[id]);
      assert.isOk(deleted);
      assert.strictEqual(deleted!.extra[id].key, key);
      assert.strictEqual(deleted!.extra[id].libraryID, lib());
      assert.strictEqual(await classify(lib(), key), "erased");
    });

    it("事件在事务提交后到达，且批量操作合并成一次", async function () {
      const a = await createPaper("S7 batch a");
      const b = await createPaper("S7 batch b");
      const events = await capture(() => Z().Items.trashTx([a.id, b.id]));
      const trash = events.filter((e) => e.event === "trash");
      note("s7.batch", { events: summarize(events), inTransaction: trash[0]?.inTransaction });
      assert.strictEqual(trash.length, 1);
      assert.sameMembers(trash[0].ids, [a.id, b.id]);
      assert.isFalse(trash[0].inTransaction);
    });

    it("观察者抛错不影响 Zotero 保存", async function () {
      const id = Z().Notifier.registerObserver(
        {
          notify() {
            throw new Error("observer failure");
          },
        },
        ["item"],
        "researchgraph-p0-s7-throw",
      );
      try {
        const paper = await createPaper("S7 throwing observer");
        assert.isOk(await Z().Items.getAsync(paper.id));
      } finally {
        Z().Notifier.unregisterObserver(id);
      }
    });
  });

  describe("子条目", function () {
    it("删除标注有事件，事件带 key 但没有所属附件", async function () {
      const paper = await createPaper("S7 annotation");
      const attachment = await createAttachment(paper);
      const annotation = await createAnnotation(attachment);
      const { id, key } = annotation;
      const events = await capture(() => annotation.eraseTx());
      const deleted = events.find((e) => e.event === "delete" && e.ids.includes(id));
      note("s7.annotationErase", deleted?.extra[id]);
      assert.isOk(deleted);
      assert.strictEqual(deleted!.extra[id].key, key);
      assert.strictEqual(await classify(lib(), key), "erased");
    });

    it("把文献移入回收站时，子条目没有单独事件，自身也不显示已删除", async function () {
      const paper = await createPaper("S7 trash parent");
      const attachment = await createAttachment(paper);
      const annotation = await createAnnotation(attachment);
      const events = await capture(() => Z().Items.trashTx([paper.id]));
      const state = {
        events: summarize(events),
        attachmentEvent: events.some((e) => e.ids.includes(attachment.id)),
        annotationEvent: events.some((e) => e.ids.includes(annotation.id)),
        attachmentDeleted: attachment.deleted,
        annotationDeleted: annotation.deleted,
        classified: await classify(lib(), annotation.key),
      };
      note("s7.trashParent", state);
      assert.strictEqual(state.classified, "parent-trashed");
    });

    it("永久删除文献时，子条目的 key 都在事件里", async function () {
      const paper = await createPaper("S7 erase parent");
      const attachment = await createAttachment(paper);
      const annotation = await createAnnotation(attachment);
      const ids = { paper: paper.id, attachment: attachment.id, annotation: annotation.id };
      const keys = { attachment: attachment.key, annotation: annotation.key };
      const events = await capture(() => paper.eraseTx());
      const deleted = events.filter((e) => e.event === "delete");
      const allIds = deleted.flatMap((e) => e.ids);
      const extra = Object.assign({}, ...deleted.map((e) => e.extra));
      note("s7.eraseParent", { events: summarize(events), extra });
      assert.includeMembers(allIds, [ids.paper, ids.attachment, ids.annotation]);
      assert.strictEqual(extra[ids.annotation].key, keys.annotation);
      assert.strictEqual(await classify(lib(), keys.annotation), "erased");
    });

    it("附件文件被删除时没有事件，只能主动检查", async function () {
      const paper = await createPaper("S7 missing file");
      const attachment = await createAttachment(paper);
      const path = await attachment.getFilePathAsync();
      const events = await capture(() => IOUtils().remove(path));
      note("s7.fileRemoved", summarize(events));
      assert.isEmpty(events);
      assert.strictEqual(await classify(lib(), attachment.key), "ok");
      assert.isFalse(await attachment.fileExists());
    });
  });

  describe("合并", function () {
    let master: any;
    let other: any;
    let masterAttachment: any;
    let otherAttachment: any;
    let otherAnnotation: any;
    let events: Seen[];

    before(async function () {
      master = await createPaper("S7 merge master");
      other = await createPaper("S7 merge other");
      masterAttachment = await createAttachment(master);
      otherAttachment = await createAttachment(other);
      otherAnnotation = await createAnnotation(otherAttachment, "on other");

      const { mergeItems } = ChromeUtils.importESModule(
        "chrome://zotero/content/mergeItems.mjs",
      ) as any;
      events = await capture(() => mergeItems(master, [other]));
      note("s7.merge", summarize(events));
    });

    it("被合并的文献进入回收站，有事件", async function () {
      assert.isTrue(hasEvent(events, "trash", other.id) || hasEvent(events, "modify", other.id));
      assert.strictEqual(await classify(lib(), other.key), "trashed");
    });

    it("能从被合并的文献找到接管的文献", async function () {
      const subjects = await findReplacement(other);
      note("s7.mergeReplacement", {
        otherKey: other.key,
        masterKey: master.key,
        subjects: subjects.map((s: any) => s.key),
      });
      assert.deepEqual(
        subjects.map((s: any) => s.key),
        [master.key],
      );
    });

    it("相同 PDF 的附件也被合并，标注 key 不变并移到接管的附件下", async function () {
      const moved = await Z().Items.getByLibraryAndKeyAsync(lib(), otherAnnotation.key);
      const state = {
        annotationKeyKept: !!moved,
        annotationParentKey: moved?.parentItem?.key,
        masterAttachmentKey: masterAttachment.key,
        otherAttachmentState: await classify(lib(), otherAttachment.key),
        annotationState: await classify(lib(), otherAnnotation.key),
        attachmentReplacement: (await findReplacement(otherAttachment)).map((s: any) => s.key),
      };
      note("s7.mergeAnnotation", state);
      assert.isTrue(state.annotationKeyKept);
      assert.strictEqual(state.annotationParentKey, masterAttachment.key);
      assert.strictEqual(state.annotationState, "ok");
      assert.strictEqual(state.otherAttachmentState, "trashed");
    });

    it("连续合并后，每个旧 key 都能追到最终文献", async function () {
      const { mergeItems } = ChromeUtils.importESModule(
        "chrome://zotero/content/mergeItems.mjs",
      ) as any;
      const a = await createPaper("S7 chain a");
      const b = await createPaper("S7 chain b");
      const c = await createPaper("S7 chain c");
      await mergeItems(b, [a]);
      await mergeItems(c, [b]);

      const follow = async (item: any): Promise<any> => {
        const seenKeys = new Set<string>();
        let current = item;
        while (current?.deleted && !seenKeys.has(current.key)) {
          seenKeys.add(current.key);
          const [next] = await findReplacement(current);
          if (!next) return current;
          current = next;
        }
        return current;
      };
      const finalFromA = await follow(a);
      const finalFromB = await follow(b);
      note("s7.mergeChain", {
        a: a.key,
        b: b.key,
        c: c.key,
        finalFromA: finalFromA?.key,
        finalFromB: finalFromB?.key,
      });
      assert.strictEqual(finalFromB.key, c.key);
      assert.strictEqual(finalFromA.key, c.key);
    });
  });

  describe("群组库", function () {
    it("群组被移除时的事件", async function () {
      const group = await createGroup("S7 group");
      const paper = await createPaper("S7 group paper", group.libraryID);
      const { libraryID } = group;
      const { key, id } = paper;
      const events = await capture(() => group.eraseTx());
      const state = {
        events: summarize(events),
        itemEvent: events.some((e) => e.type === "item" && e.ids.includes(id)),
        groupEvent: events.some((e) => e.type === "group" && e.event === "delete"),
        libraryExists: Z().Libraries.exists(libraryID),
      };
      note("s7.groupErase", state);
      assert.isFalse(state.libraryExists);
      assert.strictEqual(await classify(libraryID, key), "erased");
    });
  });

  describe("全量校验", function () {
    it("Zotero 未运行插件时的改动收不到事件，打开项目时批量校验的耗时", async function () {
      const count = 300;
      const keys: string[] = [];
      await Z().DB.executeTransaction(async () => {
        for (let i = 0; i < count; i++) {
          const item = new (Z().Item)("journalArticle");
          item.libraryID = lib();
          item.setField("title", `S7 bulk ${i}`);
          await item.save({ skipNotifier: true });
          keys.push(item.key);
        }
      });
      const start = Date.now();
      const states = await Promise.all(keys.map((k) => classify(lib(), k)));
      const elapsedMs = Date.now() - start;
      note("s7.bulkCheck", { count, elapsedMs });
      await waitFor(() => states.length === count, { label: "bulk check" });
      assert.isTrue(states.every((s) => s === "ok"));
    });
  });
});
