// «Έξοδος OSC»: both decks' state as the backend sends it over UDP to this computer only (backend services/osc_out.py,
// api/osc_out.py). Pure: the hook (lib/useOscOut.ts) reads the decks and posts what `oscBody` builds. Every field is
// clamped and cut to the route's bounds here, since one field out of range would refuse the whole body and silence both
// decks. The bounds, the sections and the twelve addresses are twins of the Python file (tests/oscOut.test.tsx).
import { camelotCode, toCamelot } from "./camelot";
import { shiftCamelot } from "./keyShift";
import { STRUCTURE_SURE, sectionKinds, type StructureSection } from "./trackStructure";

export const OSC_TICK_MS = 1000;
export const OSC_DEFAULT_PORT = 9000;
export const OSC_PORT_MIN = 1024;
export const OSC_PORT_MAX = 65535;
export const OSC_TEXT_MAX = 500;
export const OSC_KEY_MAX = 12;
export const OSC_BPM_MAX = 999;
export const OSC_SECONDS_MAX = 86400;
export const OSC_SECTIONS = ["", "intro", "buildup", "main", "drop", "break", "outro"] as const;
export const OSC_ADDRESSES = [
  ["loaded", "i"], ["title", "s"], ["artist", "s"], ["playing", "i"], ["bpm", "f"], ["key", "s"],
  ["position", "f"], ["duration", "f"], ["beat", "f"], ["section", "s"], ["gain", "f"], ["loop", "i"],
] as const;

export type OscSection = (typeof OSC_SECTIONS)[number];
export type OscDeck = { title: string; artist: string; playing: boolean; bpm: number; key: string; position: number;
  duration: number; beat: number; section: OscSection; gain: number; loop: boolean };
export type OscBody = { port: number; decks: { A: OscDeck | null; B: OscDeck | null } };
export type OscDeckInput = {
  track: { title?: string | null; artist?: string | null; file_name: string } | null;
  telemetry: { playing: boolean; bpm: number; rate: number; positionMs: number; durationMs: number; barPhase: number; loop: boolean } | null;
  /** The track's shown key text. */
  key: string | null;
  /** The key shift that sounds, 0 without one. */
  keyShift: number;
  structure: { quality: number; sections: readonly StructureSection[] } | null | undefined;
  gain: number;
};

/** An integer port from OSC_PORT_MIN to OSC_PORT_MAX. */
export function validOscPort(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= OSC_PORT_MIN && n <= OSC_PORT_MAX;
}

/** The stored port when it is valid, else the default (a damaged value reads as 9000 in the hook and in Settings). */
export function oscPortOf(stored: unknown): number {
  return validOscPort(stored) ? stored : OSC_DEFAULT_PORT;
}

/** A typed port: one to five digits and a valid port, else null. */
export function parseOscPort(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return validOscPort(n) ? n : null;
}

/** Lone surrogates dropped (the route refuses them), cut to `max` code points (what Python's max_length counts). */
export function oscText(text: string | null | undefined, max: number): string {
  return Array.from((text ?? "").replace(/\p{Cs}/gu, "")).slice(0, max).join("");
}

/** The sounding key as a Camelot code; a text the wheel does not know as it is, cut to OSC_KEY_MAX; "" without one. */
export function oscKey(shown: string | null | undefined, shift: number): string {
  const text = shown?.replace(/^~/, "").trim();
  if (!text) return "";
  const cam = toCamelot(text);
  if (!cam) return oscText(text, OSC_KEY_MAX);
  return camelotCode(shift ? shiftCamelot(cam, shift) : cam);
}

/** The part the playhead is in (its raw start, not snapped): "drop" for a main part after a build-up; "" without a sure
 *  structure or before the first section. */
export function oscSection(structure: OscDeckInput["structure"], position: number): OscSection {
  if (!structure || !(structure.quality >= STRUCTURE_SURE) || structure.sections.length === 0) return "";
  const { sections } = structure;
  const kinds = sectionKinds(sections);
  let at = -1;
  for (let i = 0; i < sections.length; i++) if (sections[i].start_s <= position) at = i;
  if (at < 0) return "";
  return kinds[at] === "main" && kinds[at - 1] === "buildup" ? "drop" : kinds[at];
}

const num = (v: number, lo: number, hi: number, bad = lo) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : bad;

/** One deck's OSC state, every field inside the route's bounds; null for an empty deck. */
export function oscDeck(input: OscDeckInput): OscDeck | null {
  const { track, telemetry } = input;
  if (!track || !telemetry) return null;
  const position = num(telemetry.positionMs / 1000, 0, OSC_SECONDS_MAX);
  const phase = telemetry.barPhase;
  return {
    title: oscText(track.title?.trim() || track.file_name, OSC_TEXT_MAX),
    artist: oscText(track.artist, OSC_TEXT_MAX),
    playing: telemetry.playing === true,
    bpm: num(telemetry.bpm * telemetry.rate, 0, OSC_BPM_MAX),
    key: oscKey(input.key, input.keyShift),
    position,
    duration: num(telemetry.durationMs / 1000, 0, OSC_SECONDS_MAX),
    beat: Number.isFinite(phase) && phase >= 0 ? num(phase * 4, 0, 4) : -1,
    section: oscSection(input.structure, position),
    gain: num(input.gain, 0, 1),
    loop: telemetry.loop === true,
  };
}

export function oscBody(port: number, A: OscDeck | null, B: OscDeck | null): OscBody {
  return { port, decks: { A, B } };
}

/** Sends what `read` gives on every tick: while a deck is loaded every tick, with both empty the empty state once. A tick
 *  during a request causes exactly one follow-up, read after it ends. Failures are dropped; `tick` never throws (it is
 *  also a listener inside the player's play-state report). */
export function createOscSender(read: () => OscBody, send: (body: OscBody) => Promise<unknown>) {
  let inFlight = false;
  let pending = false;
  let cancelled = false;
  let idleSent = false;
  function tick(): void {
    if (cancelled) return;
    if (inFlight) { pending = true; return; }
    let body: OscBody;
    try { body = read(); } catch { return; }
    const idle = !body.decks.A && !body.decks.B;
    if (idle && idleSent) return;
    inFlight = true;
    new Promise(resolve => resolve(send(body)))
      .then(() => { idleSent = idle; }, () => {})
      .finally(() => {
        inFlight = false;
        if (pending && !cancelled) { pending = false; tick(); }
      });
  }
  function cancel(): void { cancelled = true; pending = false; }
  return { tick, cancel };
}

export const OSC_TITLE = "Έξοδος OSC";
export const OSC_LABEL = "Στείλε την κατάσταση των decks με OSC";
export const OSC_HELP = "Όσο είναι ανοιχτό, το CrateMind στέλνει μία φορά το δευτερόλεπτο, και αμέσως όταν ένα deck ξεκινά ή σταματά, την κατάσταση κάθε deck (κομμάτι, BPM, key, αν παίζει, θέση, beat μέσα στο bar, μέρος του κομματιού, ένταση στο master, loop) ως μηνύματα OSC στη θύρα UDP που ορίζεις, μόνο στον ίδιο υπολογιστή (127.0.0.1). Τα διαβάζει όποιο πρόγραμμα οπτικών ή φωτισμού βάλεις να ακούει εκεί. Δεν είναι ρολόι beat: το beat είναι στιγμιότυπο της στιγμής που στάλθηκε. Τίποτα δεν φεύγει από τον υπολογιστή.";
export const OSC_PORT_LABEL = "Θύρα UDP";
export const OSC_PORT_HELP = "Από 1024 έως 65535. Προεπιλογή: 9000.";
export const OSC_PORT_BAD = "Γράψε μια θύρα από 1024 έως 65535.";
export const OSC_MESSAGES = "Μηνύματα";
export const OSC_MESSAGES_NOTE = "Κάθε deck φτάνει ως ένα bundle με τα δώδεκα μηνύματά του. Το ίδιο για το deck b.";
export const OSC_TYPE_WORD: Record<"i" | "f" | "s", string> = { i: "ακέραιος", f: "δεκαδικός", s: "κείμενο" };
export const OSC_ADDRESS_HELP: Record<(typeof OSC_ADDRESSES)[number][0], string> = {
  loaded: "φορτωμένο (1) ή άδειο (0)",
  title: "τίτλος",
  artist: "καλλιτέχνης",
  playing: "παίζει (1) ή όχι (0)",
  bpm: "BPM όπως ακούγεται",
  key: "key όπως ακούγεται, σε Camelot",
  position: "θέση σε δευτερόλεπτα",
  duration: "διάρκεια σε δευτερόλεπτα",
  beat: "θέση μέσα στο bar, από 0 έως 4· −1 όταν δεν είναι γνωστή",
  section: "μέρος: intro, buildup, main, drop, break, outro ή κενό",
  gain: "ένταση του deck στο master, από 0 έως 1",
  loop: "loop ενεργό (1) ή όχι (0)",
};
