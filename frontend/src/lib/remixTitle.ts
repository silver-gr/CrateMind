import { looseFold } from "./searchSuggest";

/** A trailing «(… Remix)» or «[… Remix]» («Rmx» too), with what stands before «Remix». */
const REMIX = /\s*[([]\s*([^()[\]]*?)\s*\b(?:remix|rmx)\s*[)\]]\s*$/i;

/**
 * The Library table's title and artist lines (the owner, 2026-12-12): a title's trailing remix bracket leaves the
 * title and stands after the artist, faint. «(Remix)» when the remixer is the shown artist (or not named), else the
 * bracket as it was («(KrankZinnig Remix)»), so who made the remix is never lost. Null when the title has no such
 * bracket or nothing would be left of it.
 */
export function splitRemix(title: string, artist: string | null | undefined): { title: string; tag: string } | null {
  const match = REMIX.exec(title);
  if (!match) return null;
  const rest = title.slice(0, match.index).trim();
  if (!rest) return null;
  const by = match[1].trim();
  const own = !by || (!!artist && looseFold(artist).includes(looseFold(by)));
  return { title: rest, tag: own ? "(Remix)" : `(${by} Remix)` };
}
