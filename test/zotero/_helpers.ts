/* P0 探测用例的公共工具。所有数据都写入 zotero-plugin test 的临时数据目录。 */

export const Z = () => Zotero as unknown as Record<string, any>;
export const win = () => Zotero.getMainWindow() as unknown as Record<string, any>;

const observations: Record<string, unknown> = {};

/** 记录实际观察到的行为，写入 <数据目录>/p0-observations.json 供整理 P0 报告。 */
export function note(key: string, value: unknown): void {
  observations[key] = value;
}

export async function flushNotes(): Promise<void> {
  const path = PathUtils.join(Z().DataDirectory.dir, "p0-observations.json");
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(await (globalThis as any).IOUtils.readUTF8(path));
  } catch {
    // 首次写入时文件不存在。
  }
  await (globalThis as any).IOUtils.writeUTF8(
    path,
    JSON.stringify({ ...existing, ...observations }, null, 2),
  );
}

export async function createPaper(title: string, libraryID?: number): Promise<any> {
  const item = new (Z().Item)("journalArticle");
  item.libraryID = libraryID ?? Z().Libraries.userLibraryID;
  item.setField("title", title);
  await item.saveTx();
  return item;
}

export async function createCollection(name: string, libraryID?: number): Promise<any> {
  const collection = new (Z().Collection)();
  collection.libraryID = libraryID ?? Z().Libraries.userLibraryID;
  collection.name = name;
  await collection.saveTx();
  return collection;
}

export async function createGroup(name: string): Promise<any> {
  const group = new (Z().Group)();
  group.id = Z().Utilities.rand(10000, 1000000);
  group.name = name;
  group.description = "";
  group.editable = true;
  group.filesEditable = true;
  group.version = 1;
  group.archived = false;
  await group.saveTx();
  return group;
}

/** 生成一个多页、内容合法的最小 PDF。 */
export function minimalPdf(pages: number): Uint8Array {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (let i = 0; i < pages; i++) {
    const pageObj = 4 + i * 2;
    const content = `BT /F1 24 Tf 72 700 Td (Page ${i + 1} sample result) Tj ET`;
    objects[pageObj] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObj + 1} 0 R >>`;
    objects[pageObj + 1] =
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  }

  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = body.length;
    body += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) {
    body += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

export async function waitFor<T>(
  probe: () => T | Promise<T>,
  { timeout = 15000, interval = 100, label = "condition" } = {},
): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    let value: T | undefined;
    try {
      value = await probe();
    } catch {
      value = undefined;
    }
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await Z().Promise.delay(interval);
  }
}
