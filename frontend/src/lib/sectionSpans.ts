import type { Theme } from "./theme";
import { sectionKinds, sectionNames, structureDuration, type MixPoint, type SectionKind, type StructureSection } from "./trackStructure";

/** The one place for the parts' colours on the decks (lanes, overview, ticks): existing tokens only, never cyan (playhead, loop) or rose. */
export const SECTION_COLOR: Record<SectionKind, string> = { intro: "var(--cm-chartreuse)", buildup: "var(--cm-amber)", main: "var(--cm-magenta)", break: "var(--cm-blue)", outro: "var(--cm-violet)" };

// Canvas cannot read CSS variables: each part colour is resolved when first asked for, once per theme, and kept only once
// it is not empty (a read before the stylesheet settled is tried again on the next draw). Never read at import.
const partColours = new Map<string, string>();
/**
 * A part's colour for a canvas `fillStyle`. A caller sets `fillStyle = "#000"`, then this colour, and skips the fill when
 * `fillStyle` still reads `#000000` (an engine without `oklch()`), so a part keeps its frequency colours instead of turning black.
 */
export function partColour(kind: SectionKind, theme: Theme): string {
  const value = SECTION_COLOR[kind];
  const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (!name) return value;
  const key = `${theme}:${name}`;
  let resolved = partColours.get(key);
  if (!resolved) {
    resolved = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (resolved) partColours.set(key, resolved);
  }
  return resolved;
}

/** A part of the track as a span: from its start (0 for the first) to the next part's start (the duration for the last). */
export type SectionSpan = { start_s: number; end_s: number; kind: SectionKind; name: string; bass: boolean };

/** One span per section, covering 0..duration once with no gap (`structureDuration` when the duration is unknown). */
export function sectionSpans(sections: StructureSection[], duration: number): SectionSpan[] {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : structureDuration(sections);
  if (!(dur > 0)) return [];
  const kinds = sectionKinds(sections);
  const names = sectionNames(sections);
  return sections.map((s, i) => {
    const start_s = Math.max(0, Math.min(dur, i === 0 ? 0 : s.start_s));
    const end_s = Math.max(start_s, Math.min(dur, i + 1 < sections.length ? sections[i + 1].start_s : dur));
    return { start_s, end_s, kind: kinds[i], name: names[i], bass: s.bass };
  });
}

/** The part that starts at a mix point, for the overview's coloured ticks. */
export const MIX_POINT_SECTION: Record<MixPoint["kind"], SectionKind> = { "first-bass": "main", return: "main", "build-up": "buildup", break: "break", "last-out": "outro" };

export const SECTION_COLOURS_LABEL = "Επισήμανση μερών";
export const SECTION_COLOURS_HELP = "Στις μεγάλες κυματομορφές, κάθε μέρος παίρνει μια απαλή απόχρωση και μια γραμμή στο χρώμα του στην εξωτερική άκρη, και η αρχή του γράφει το όνομά του δίπλα στον αριθμό του bar («1 Drop»). Στις μικρές, όταν το χρώμα τους είναι «Συχνότητες» και η «Γραμμή φράσεων» είναι κλειστή, μια λεπτή λωρίδα δείχνει τα μέρη και τα σημάδια μπάσου παίρνουν το χρώμα τους. Εισαγωγή πράσινο, build-up κεχριμπαρί, κύριο μέρος και drop ματζέντα, break μπλε, κλείσιμο βιολετί· αχνότερα όταν η δομή δεν είναι σίγουρη.";
/** The same switch in the lanes' popover, in one sentence. */
export const SECTION_COLOURS_SHORT = "Απόχρωση και γραμμή στο χρώμα κάθε μέρους, και το όνομά του στην αρχή του («1 Drop»).";
