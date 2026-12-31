/** 用户拖动排序用的小工具，不依赖其他模块，避免循环引用。 */

/** 新建时的默认名称：取还没被现有名称用掉的最小编号（删掉“新类型 1”后再建，还是“新类型 1”）。 */
export function nextNumberedName(existing: readonly string[], make: (n: number) => string): string {
  const taken = new Set(existing);
  for (let n = 1; ; n++) if (!taken.has(make(n))) return make(n);
}
/** 按用户排好的顺序排；没排过的保持原来的相对顺序，排在后面。 */
export function applyOrder<T extends string>(ids: readonly T[], order: readonly string[]): T[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return ids
    .map((id, index) => ({ id, index }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.index - b.index)
    .map((x) => x.id);
}

/** 把 moving 挪到 target 前面（after 为 true 时挪到后面），返回新的完整顺序。 */
export function moveInOrder(ids: readonly string[], moving: string, target: string, after = false): string[] {
  if (moving === target) return [...ids];
  const rest = ids.filter((id) => id !== moving);
  const at = rest.indexOf(target);
  if (at < 0) return [...ids];
  rest.splice(after ? at + 1 : at, 0, moving);
  return rest;
}


/** Shortcut numbers belong to the full ordered catalogue, never a filtered menu. */
export function shortcutNumber(ids: readonly string[], id: string): number | null {
  const index = ids.indexOf(id);
  return index >= 0 && index < 9 ? index + 1 : null;
}
