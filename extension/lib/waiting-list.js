// Requests spoken in Live while a task runs: they wait their turn, in order (Dec 30 2026). Pure.
export function waitingList(max, items = []) {
  let list = items.slice(0, max);
  return {
    list: () => list.map((x) => ({ ...x })),
    // false: the list is full, the sentence is not kept.
    add(item) {
      if (list.some((x) => x.id === item.id)) return true;
      if (list.length >= max) return false;
      list.push(item);
      return true;
    },
    remove(id) { const n = list.length; list = list.filter((x) => x.id !== id); return list.length < n; },
    next: () => list.shift() ?? null,
    clear: () => { list = []; },
  };
}
