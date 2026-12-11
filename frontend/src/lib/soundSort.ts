// «Ταξινόμηση κατά ήχο»: the Library's rows ordered by similar sound to one seed track (the selected one, or the deck that
// plays), from GET /api/tracks/{id}/similar-order. Pure; the hook is lib/useSoundSort.ts.
import type { DeckId } from "./player";
import { emptySimilarText } from "./similarSound";

export interface SimilarOrder { track_id: number; measured: boolean; unmeasurable?: boolean; missing?: boolean; library_measured: number; ids: number[] }
export type SoundSeed = { kind: "track"; id: number; label: string } | { kind: "playing" };
/** `deck`: the playing kind's deck. */
export interface SoundOrder { seedId: number; ids: number[]; label: string; deck: DeckId | null }
export const SOUND_SORT_FAILED = "Δεν ήταν δυνατή η ταξινόμηση κατά ήχο";

/** A NEW array: the seed's row first, then the rows in `ids` order, then the rows not in `ids` (no measured sound) in their present order. */
export function sortBySound<T extends { id: number }>(tracks: readonly T[], seedId: number, ids: readonly number[]): T[] {
  const rank = new Map<number, number>();
  ids.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  const seed: T[] = [], ranked: T[] = [], rest: T[] = [];
  for (const t of tracks) {
    if (t.id === seedId) seed.push(t);
    else if (rank.has(t.id)) ranked.push(t);
    else rest.push(t);
  }
  ranked.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...seed, ...ranked, ...rest];
}

/** «σειρά: παρόμοιος ήχος με «Τίτλος»»; for the playing kind «σειρά: παρόμοιος ήχος με το Deck A · «Τίτλος»». */
export function soundOrderNote(order: Pick<SoundOrder, "label" | "deck">): string {
  return order.deck ? `σειρά: παρόμοιος ήχος με το Deck ${order.deck} · «${order.label}»` : `σειρά: παρόμοιος ήχος με «${order.label}»`;
}

/** Why this seed cannot order the list (the drawer's own words), or null when it can. */
export function unsortableText(answer: SimilarOrder): { title: string; body: string } | null {
  return answer.measured ? null : emptySimilarText({ ...answer, items: [] });
}
