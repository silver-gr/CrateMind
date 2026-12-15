import { currentColorPalette } from "./colorPalette";
import type { Theme } from "./theme";
import { sectionParts, structureDuration, type MixPoint, type SectionKind, type StructureSection } from "./trackStructure";

/** The parts' shared palette on lanes, overviews, maps and cue flags; display roles use their own theme tokens. */
export const SECTION_COLOR: Record<SectionKind, string> = {
  intro: "var(--cm-part-edge)", outro: "var(--cm-part-edge)", main: "var(--cm-part-groove)", groove: "var(--cm-part-groove)",
  drop: "var(--cm-part-drop)", break: "var(--cm-part-break)", breakdown: "var(--cm-part-down)", buildup: "var(--cm-part-build)",
};

// Canvas cannot read CSS variables: each part colour is resolved when first asked for, once per appearance and accent, and kept only once
// it is not empty (a read before the stylesheet settled is tried again on the next draw). Never read at import.
const partColours = new Map<string, string>();
let cachedPalette = currentColorPalette();
/**
 * A part's colour for a canvas `fillStyle`. A caller sets `fillStyle = "#000"`, then this colour, and skips the fill when
 * `fillStyle` still reads `#000000` (an engine without `oklch()`), so a part keeps its frequency colours instead of turning black.
 */
export function partColour(kind: SectionKind, theme: Theme): string {
  const value = SECTION_COLOR[kind];
  const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (!name) return value;
  if (cachedPalette !== currentColorPalette()) {
    partColours.clear();
    cachedPalette = currentColorPalette();
  }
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

/** One span per display subpart, covering 0..duration once with no gap (`structureDuration` when the duration is unknown). */
export function sectionSpans(sections: StructureSection[], duration: number): SectionSpan[] {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : structureDuration(sections);
  if (!(dur > 0)) return [];
  const parts = sectionParts(sections, dur);
  return parts.map((p, i) => {
    const start_s = Math.max(0, Math.min(dur, i === 0 ? 0 : p.start_s));
    const end_s = Math.max(start_s, Math.min(dur, parts[i + 1]?.start_s ?? dur));
    return { start_s, end_s, kind: p.kind, name: p.name, bass: p.bass };
  });
}

/** The part that starts at a mix point, for the overview's coloured ticks. */
export const MIX_POINT_SECTION: Record<MixPoint["kind"], SectionKind> = { "first-bass": "main", return: "main", "build-up": "buildup", break: "break", "last-out": "outro" };

/** A mix tick keeps the actual measured parent's display role, even when a sound subdivision follows it. */
export function mixPointSection(point: MixPoint, sections: StructureSection[]): SectionKind {
  return sectionParts(sections).find(p => p.start_s === point.time_s && !p.change)?.kind ?? MIX_POINT_SECTION[point.kind];
}

export const SECTION_COLOURS_LABEL = "Επισήμανση μερών";
export const SECTION_COLOURS_HELP = "Στις μεγάλες κυματομορφές, κάθε μέρος παίρνει μια απαλή απόχρωση και μια γραμμή στο χρώμα του στην εξωτερική άκρη, και η αρχή του γράφει το όνομά του δίπλα στον αριθμό του bar («1 Drop»). Στις μικρές, όταν το χρώμα τους είναι «Συχνότητες» και η «Γραμμή φράσεων» είναι κλειστή, μια λεπτή λωρίδα δείχνει τα μέρη και τα σημάδια μπάσου παίρνουν το χρώμα τους. Εισαγωγή και κλείσιμο μπλε, groove τιρκουάζ, drop βιολετί, break γκρι, breakdown χρυσαφί, build-up πορτοκαλί· αχνότερα όταν η δομή δεν είναι σίγουρη.";
/** The same switch in the lanes' popover, in one sentence. */
export const SECTION_COLOURS_SHORT = "Απόχρωση και γραμμή στο χρώμα κάθε μέρους, και το όνομά του στην αρχή του («1 Drop»).";
