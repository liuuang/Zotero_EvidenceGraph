/**
 * 每个节点最后是谁改的：AI 还是本机的用户。从操作日志推出来，不另外存。
 *
 * 撤销和重做本身不算修改，它们让原来那一批修改失效或重新生效，
 * 所以要看原批次此刻是否有效。导入的数据不知道是谁写的，不算任何人。
 */

export type Editor = "ai" | "human";

export interface BatchRow {
  id: number;
  origin: string;
  revertedBy: number | null;
}

export interface EntryRow {
  seq: number;
  batchId: number;
  entityId: string;
}

export interface NodeEditor {
  nodeId: string;
  editor: Editor;
}

export function lastEditors(batches: readonly BatchRow[], entries: readonly EntryRow[]): NodeEditor[] {
  const byId = new Map(batches.map((batch) => [batch.id, batch]));
  const memo = new Map<number, boolean>();

  /**
   * 被撤销的批次无效；撤销它的那一批又被重做撤销时，它重新有效。
   * 沿撤销链走到头，按链长的奇偶判断。链条异常（缺批次或成环）时当作有效，宁可多显示也不要漏掉。
   */
  const active = (id: number): boolean => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    const chain: number[] = [];
    const visited = new Set<number>();
    let current: number | null = id;
    let broken = false;
    while (current !== null) {
      if (visited.has(current)) {
        broken = true;
        break;
      }
      visited.add(current);
      chain.push(current);
      const batch = byId.get(current);
      if (!batch) {
        broken = true;
        break;
      }
      current = batch.revertedBy;
    }
    // 链上最后一批有效；往前每一批都和后一批相反。
    const result = broken ? true : (chain.length - 1) % 2 === 0;
    memo.set(id, result);
    return result;
  };

  const latest = new Map<string, { seq: number; editor: Editor }>();
  for (const entry of entries) {
    const batch = byId.get(entry.batchId);
    if (!batch || (batch.origin !== "ai" && batch.origin !== "human")) continue;
    if (!active(batch.id)) continue;
    const current = latest.get(entry.entityId);
    if (!current || entry.seq > current.seq) {
      latest.set(entry.entityId, { seq: entry.seq, editor: batch.origin });
    }
  }
  return [...latest]
    .map(([nodeId, { editor }]) => ({ nodeId, editor }))
    .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
}
