/**
 * Stable React keys for the set timeline's rows. A row's stored `position` changes when the server renumbers the set
 * after a reorder (and on every reload), so a key made from it moved the two swapped rows back and forth: the layout
 * animation of a chevron move ran twice, the second time with the content already swapped. A row keeps its key while
 * it is the same row object (a move or a drag keeps the objects), or, failing that, while the row at its index (then
 * at its position) holds the same track: a renumbered or reloaded order keeps every key.
 */
export function carryRowKeys<R extends { position: number; track: { id: number } }>(
  previous: readonly { row: R; key: string }[],
  next: readonly R[],
  fresh: () => string,
): string[] {
  const used = new Set<string>();
  const take = (key: string | undefined) => (key !== undefined && !used.has(key) ? (used.add(key), key) : undefined);
  const byObject = new Map(previous.map(entry => [entry.row, entry.key]));
  const first = next.map(row => take(byObject.get(row)));
  return next.map((row, i) => first[i]
    ?? (previous[i]?.row.track.id === row.track.id ? take(previous[i].key) : undefined)
    ?? take(previous.find(entry => entry.row.position === row.position && entry.row.track.id === row.track.id)?.key)
    ?? take(fresh())!);
}
