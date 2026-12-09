// What the eight pads show and do on screen while a deck's pad bank is not Cue: the same actions the controller's pads
// send (lib/midi.ts), as data, with each pad's colour, glyph and meter. Pure.
import type { ComponentType } from "react";
import { ArrowLeftRight, CheckCircle2, Flag, ListPlus, Star } from "./icons";
import { JUMP_BARS, JUMP_BAR_LABELS, PART_JUMP_LABELS, PART_JUMP_TITLES, jumpBarTitle } from "./jumpPads";
import { getControllerDevice, padBankButtons } from "./controllers";
import type { MenuEntry } from "./menus/entries";
import { PAD_BANKS, PAD_BANK_LABEL, type PadBank } from "./padBank";
import { getPref, type LibraryProfile } from "./prefs";
import type { ChipTone } from "./queryChips";
import { ROLE_LOOK, STATUS_LOOK } from "./roleLook";
import { ratingBankPad, statusBankAction } from "./tagKeys";
import { BAND_SCALES, bandCount, bandOf, type BandScale, type RoleValue } from "./tasteProfile";
import type { Profile, Track } from "./types";

/**
 * A pad's colour: one of the app's tones, or step `at` (0-based) of `of` on a meter's ramp, which `fillColor`
 * (components/ui/BandMeter.tsx) draws, so a band pad is the colour of the band it lights on the deck's meters.
 */
export type PadColor = { tone: ChipTone } | { ramp: BandScale; at: number; of: number };

/**
 * One pad's face. `label`: the large text; `caption`: a small line under it; `title`: the tooltip (what the pad does, and
 * what Shift + pad does). `off`: the pad does nothing in this layer. `meter`: the band it writes, drawn as the meter it
 * fills; `stars`: a transition rating; `size`: a bar jump's size, 1-4 for 4, 8, 16 and 32 bars (the bigger, the stronger
 * its tint). `current`: the loaded track already holds what the pad writes (its band, its status or one of its roles).
 */
export type BankPadFace = {
  label: string;
  caption: string;
  title: string;
  off: boolean;
  color: PadColor;
  icon?: ComponentType<{ className?: string }>;
  meter?: { scale: BandScale; band: number };
  stars?: number;
  size?: number;
  current: boolean;
};

/** The loaded track's fields that a rating or status pad can hold. */
export type PadTrackValues = Partial<Pick<Track, "personal_status" | "energy" | "darkness" | "valence" | "melody" | "set_role">>;

/** What a press sends: a deck command the player already handles, or a jump (lib/jumpPadActions.ts). */
export type BankPadPress = { kind: "deck"; cmd: "tag" | "status"; value: number } | { kind: "jump"; pad: number; shifted: boolean }
  | { kind: "pair"; rating: number } | { kind: "set-add" } | null;

const NOTHING = "δεν κάνει τίποτα";
const withShift = (plain: string, shifted: string) => `${plain} · Shift + pad: ${shifted}`;
const short = (label: string) => label.replace(/^ρόλος\s+/, "");
const MUTED: PadColor = { tone: "muted" };
const JUMP: PadColor = { tone: "blue" };
const JUMP_SIZES = [4, 8, 16, 32];
const isBandScale = (key: string): key is BandScale => (BAND_SCALES as readonly string[]).includes(key);

/**
 * A written value's look: a status or a role takes its tone and icon (`STATUS_LOOK`, `ROLE_LOOK`), a DJ band its place on
 * its meter, therapy's digits their step on the deck meters' ramps (arousal energy's, valence darkness's).
 */
function lookOf(patch: Partial<Profile>, profile: LibraryProfile): Pick<BankPadFace, "color" | "icon" | "meter"> {
  const [key, value] = Object.entries(patch)[0] ?? [];
  if (key === "personal_status" || key === "set_role") {
    const look = key === "personal_status" ? STATUS_LOOK[value as keyof typeof STATUS_LOOK] : ROLE_LOOK[value as RoleValue];
    return look ? { color: { tone: look.tone }, icon: look.icon } : { color: MUTED };
  }
  if (typeof value !== "number") return { color: MUTED };
  if (profile === "dj" && isBandScale(key)) {
    const band = bandOf(key, value) ?? 1;
    return { color: { ramp: key, at: band - 1, of: bandCount(key) }, meter: { scale: key, band } };
  }
  if (key === "energy" || key === "valence") return { color: { ramp: key === "energy" ? "energy" : "darkness", at: value - 1, of: 10 } };
  return { color: { tone: "chartreuse" } }; // therapy's «μελωδικό»
}

/** Whether the track already holds what `patch` writes: the same band (DJ), the same value, or the role among its roles. */
function holds(patch: Partial<Profile>, values: PadTrackValues | null | undefined, profile: LibraryProfile): boolean {
  if (!values) return false;
  const entries = Object.entries(patch);
  return entries.length > 0 && entries.every(([key, wanted]) => {
    const now = (values as Record<string, unknown>)[key];
    if (now == null || wanted == null) return false;
    if (key === "set_role") return String(now).split(",").map(role => role.trim()).includes(String(wanted));
    if (profile === "dj" && isBandScale(key)) return bandOf(key, Number(now)) === bandOf(key, Number(wanted));
    return now === wanted;
  });
}

/**
 * The eight faces of `bank` (never the cue bank) in its plain layer, or with `shifted` its Shift layer. `values`, the
 * loaded track's fields, mark the pads whose value the track already holds.
 */
export function bankPadFaces(bank: Exclude<PadBank, "cue">, shifted: boolean, profile: LibraryProfile = getPref("libraryProfile"), values?: PadTrackValues | null): BankPadFace[] {
  return Array.from({ length: 8 }, (_, pad): BankPadFace => {
    if (bank === "jump") {
      const bars = jumpBarTitle(JUMP_BARS[pad]);
      return shifted
        ? { label: PART_JUMP_LABELS[pad], caption: "", title: `${PART_JUMP_TITLES[pad]} · χωρίς Shift: ${bars}`, off: false, color: JUMP, current: false }
        : { label: JUMP_BAR_LABELS[pad], caption: "bars", title: withShift(bars, PART_JUMP_TITLES[pad]), off: false, color: JUMP,
          size: JUMP_SIZES.indexOf(Math.abs(JUMP_BARS[pad])) + 1, current: false };
    }
    if (bank === "tag") {
      const [plain, other] = [ratingBankPad(pad, profile), ratingBankPad(pad + 8, profile)];
      const [mine, theirs] = shifted ? [other, plain] : [plain, other];
      const name = (face: typeof mine) => face ? `${face.caption} ${face.label}` : NOTHING;
      if (!mine) return { label: "", caption: "", title: NOTHING, off: true, color: MUTED, current: false };
      return { label: mine.label, caption: mine.caption, title: `${name(mine)} · ${shifted ? "χωρίς Shift" : "Shift + pad"}: ${name(theirs)}`, off: false,
        ...lookOf(mine.action.patch, profile), current: holds(mine.action.patch, values, profile) };
    }
    const action = statusBankAction(pad, profile);
    const plain = action?.label ?? NOTHING;
    const upper = pad < 5 ? `βαθμολογία ${pad + 1}/5 για τη μετάβαση από το προηγούμενο track σε αυτό` : pad === 5 ? "προσθήκη του track στο ενεργό set" : NOTHING;
    if (shifted) {
      const title = `${upper} · χωρίς Shift: ${plain}`;
      if (pad < 5) return { label: String(pad + 1), caption: "μετάβαση", title, off: false, color: { tone: "amber" }, stars: pad + 1, current: false };
      if (pad === 5) return { label: "Στο set", caption: "ενεργό set", title, off: false, color: { tone: "cyan" }, icon: ListPlus, current: false };
      return { label: "", caption: "", title, off: true, color: MUTED, current: false };
    }
    if (!action) return { label: "", caption: "", title: withShift(plain, upper), off: true, color: MUTED, current: false };
    const caption = "set_role" in action.patch ? "ρόλος" : "personal_status" in action.patch ? "κατάσταση" : "";
    return { label: short(action.label), caption, title: withShift(plain, upper), off: false, ...lookOf(action.patch, profile), current: holds(action.patch, values, profile) };
  });
}

/** What pad `pad` (0..7) of `bank` sends when pressed, exactly as `padOutputs` in lib/midi.ts decodes the hardware pad. */
export function bankPadPress(bank: Exclude<PadBank, "cue">, pad: number, shifted: boolean, profile: LibraryProfile = getPref("libraryProfile")): BankPadPress {
  if (bank === "jump") return { kind: "jump", pad, shifted };
  if (bank === "tag") return ratingBankPad(pad + (shifted ? 8 : 0), profile) ? { kind: "deck", cmd: "tag", value: pad + (shifted ? 8 : 0) } : null;
  if (shifted) return pad < 5 ? { kind: "pair", rating: pad + 1 } : pad === 5 ? { kind: "set-add" } : null;
  return statusBankAction(pad, profile) ? { kind: "deck", cmd: "status", value: pad } : null;
}

/**
 * A glyph per bank, for «Ομάδα pads» and the bank rail beside the pads: a flag for the cues, a star for the ratings,
 * two arrows for the jumps, a check for the statuses.
 */
export const PAD_BANK_ICON: Record<PadBank, typeof Flag> = { cue: Flag, tag: Star, jump: ArrowLeftRight, status: CheckCircle2 };

/** «Ομάδα pads»: the four banks as a radio list, each with its glyph and the controller button that chooses it. */
export const padBankMenuEntries = (current: PadBank, choose: (bank: PadBank) => void): MenuEntry[] =>
  PAD_BANKS.map(bank => ({ type: "radio", icon: PAD_BANK_ICON[bank], label: PAD_BANK_LABEL[bank], shortcut: padBankButtons(getControllerDevice())[bank], checked: bank === current, onSelect: () => choose(bank) }));

/** The controller help's «Ομάδες pads» (Settings): one row per pad-mode button. */
export const PAD_MODE_HELP: readonly { bank: PadBank; text: string }[] = [
  { bank: "cue", text: "Τα cue pads: πάτημα για μετάβαση στο cue ή, σε άδειο pad, cue στο τρέχον σημείο· Shift + pad το διαγράφει." },
  { bank: "tag", text: "Pads 1–5: ενέργεια (ηρεμία, ζέσταμα, ροή, ώθηση, αιχμή)· pads 6–8: μελωδία (υφή, μοτίβα, μελωδικό). Shift + pads 1–5: σκοτεινότητα (καθόλου έως βαθύ σκοτάδι)· Shift + pads 6–8: εγκεκριμένο, BANGER, απόφυγε." },
  { bank: "jump", text: "Πάνω σειρά: πίσω 32, 16, 8, 4 bars· κάτω σειρά: μπροστά 4, 8, 16, 32 bars, χωρίς να χάνεται το beat. Shift + pad: μέρη του κομματιού (αρχή, πρώτο μπάσο, προηγούμενο και επόμενο μέρος, επόμενο drop, επόμενο break, τελευταίο drop, τελευταίο μέρος)." },
  { bank: "status", text: "Pads 1–7: εγκεκριμένο, BANGER, απόφυγε, ρόλος γέφυρα, άνοιγμα, ανάσα, κλείσιμο. Shift + pads 1–5: βαθμολογία 1–5 για τη μετάβαση από το προηγούμενο κομμάτι σε αυτό του deck· Shift + pad 6: το κομμάτι του deck στο ενεργό set των Αρχείων." },
];
