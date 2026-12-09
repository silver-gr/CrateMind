import { sectionKinds, sectionNames, structureDuration, type MixPoint, type SectionKind, type StructureSection } from "./trackStructure";

/** The one place for the parts' colours on the decks (lanes, overview, ticks): existing tokens only, never cyan (playhead, loop) or rose. */
export const SECTION_COLOR: Record<SectionKind, string> = { intro: "var(--cm-chartreuse)", buildup: "var(--cm-amber)", main: "var(--cm-magenta)", break: "var(--cm-blue)", outro: "var(--cm-violet)" };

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

export const SECTION_COLOURS_LABEL = "Χρώματα στα μέρη του track";
export const SECTION_COLOURS_HELP = "Στις κυματομορφές των decks, μια λωρίδα δείχνει κάθε μέρος με το χρώμα του: εισαγωγή πράσινο, build-up κεχριμπαρί, κύριο μέρος και drop ματζέντα, break μπλε, κλείσιμο βιολετί. Χαμηλότερη όπου δεν παίζει μπάσο, αχνή όταν η δομή είναι αβέβαιη.";
