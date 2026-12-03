// What the eight pads show and do on screen while a deck's pad bank is not Cue: the same actions the controller's pads
// send (lib/midi.ts), as data. Pure.
import { ArrowLeftRight, CheckCircle2, Flag, Star } from "./icons";
import { JUMP_BARS, JUMP_BAR_LABELS, PART_JUMP_LABELS, PART_JUMP_TITLES, jumpBarTitle } from "./jumpPads";
import type { MenuEntry } from "./menus/entries";
import { PAD_BANKS, PAD_BANK_BUTTON, PAD_BANK_LABEL, type PadBank } from "./padBank";
import { getPref, type LibraryProfile } from "./prefs";
import { ratingBankPad, statusBankAction } from "./tagKeys";

/** The short name on the on-screen switch, in the order of the controller's four mode buttons. */
export const PAD_BANK_SHORT: Record<PadBank, string> = { cue: "Cue", tag: "Βαθμ.", jump: "Jump", status: "Κατ." };

/**
 * One pad's face. `label`: the large text; `caption`: a small line under it; `title`: the tooltip (what the pad does, and
 * what Shift + pad does). `off`: the pad does nothing in this layer.
 */
export type BankPadFace = { label: string; caption: string; title: string; off: boolean };

/** What a press sends: a deck command the player already handles, or a jump (lib/jumpPadActions.ts). */
export type BankPadPress = { kind: "deck"; cmd: "tag" | "status"; value: number } | { kind: "jump"; pad: number; shifted: boolean }
  | { kind: "pair"; rating: number } | { kind: "set-add" } | null;

const NOTHING = "δεν κάνει τίποτα";
const withShift = (plain: string, shifted: string) => `${plain} · Shift + pad: ${shifted}`;
const short = (label: string) => label.replace(/^ρόλος\s+/, "");

/** The eight faces of `bank` (never the cue bank) in its plain layer, or with `shifted` its Shift layer. */
export function bankPadFaces(bank: Exclude<PadBank, "cue">, shifted: boolean, profile: LibraryProfile = getPref("libraryProfile")): BankPadFace[] {
  return Array.from({ length: 8 }, (_, pad): BankPadFace => {
    if (bank === "jump") {
      const bars = jumpBarTitle(JUMP_BARS[pad]);
      return shifted
        ? { label: PART_JUMP_LABELS[pad], caption: "", title: `${PART_JUMP_TITLES[pad]} · χωρίς Shift: ${bars}`, off: false }
        : { label: JUMP_BAR_LABELS[pad], caption: "bars", title: withShift(bars, PART_JUMP_TITLES[pad]), off: false };
    }
    if (bank === "tag") {
      const [plain, other] = [ratingBankPad(pad, profile), ratingBankPad(pad + 8, profile)];
      const [mine, theirs] = shifted ? [other, plain] : [plain, other];
      const name = (face: typeof mine) => face ? `${face.caption} ${face.label}` : NOTHING;
      return { label: mine?.label ?? "", caption: mine?.caption ?? "", title: mine ? `${name(mine)} · ${shifted ? "χωρίς Shift" : "Shift + pad"}: ${name(theirs)}` : NOTHING, off: !mine };
    }
    const action = statusBankAction(pad, profile);
    const plain = action?.label ?? NOTHING;
    const upper = pad < 5 ? `βαθμολογία ${pad + 1}/5 για τη μετάβαση από το προηγούμενο track σε αυτό` : pad === 5 ? "προσθήκη του track στο ενεργό set" : NOTHING;
    if (shifted) return { label: pad < 5 ? String(pad + 1) : pad === 5 ? "Στο set" : "", caption: pad < 5 ? "μετάβαση" : "", title: `${upper} · χωρίς Shift: ${plain}`, off: pad > 5 };
    return { label: action ? short(action.label) : "", caption: "", title: withShift(plain, upper), off: !action };
  });
}

/** What pad `pad` (0..7) of `bank` sends when pressed, exactly as `padOutputs` in lib/midi.ts decodes the hardware pad. */
export function bankPadPress(bank: Exclude<PadBank, "cue">, pad: number, shifted: boolean, profile: LibraryProfile = getPref("libraryProfile")): BankPadPress {
  if (bank === "jump") return { kind: "jump", pad, shifted };
  if (bank === "tag") return ratingBankPad(pad + (shifted ? 8 : 0), profile) ? { kind: "deck", cmd: "tag", value: pad + (shifted ? 8 : 0) } : null;
  if (shifted) return pad < 5 ? { kind: "pair", rating: pad + 1 } : pad === 5 ? { kind: "set-add" } : null;
  return statusBankAction(pad, profile) ? { kind: "deck", cmd: "status", value: pad } : null;
}

/** A glyph per bank, for «Ομάδα pads»: a flag for the cues, a star for the ratings, two arrows for the jumps, a check for the statuses. */
export const PAD_BANK_ICON: Record<PadBank, typeof Flag> = { cue: Flag, tag: Star, jump: ArrowLeftRight, status: CheckCircle2 };

/** «Ομάδα pads»: the four banks as a radio list, each with its glyph and the controller button that chooses it. */
export const padBankMenuEntries = (current: PadBank, choose: (bank: PadBank) => void): MenuEntry[] =>
  PAD_BANKS.map(bank => ({ type: "radio", icon: PAD_BANK_ICON[bank], label: PAD_BANK_LABEL[bank], shortcut: PAD_BANK_BUTTON[bank], checked: bank === current, onSelect: () => choose(bank) }));

/** The controller help's «Ομάδες pads» (Settings): one row per pad-mode button. */
export const PAD_MODE_HELP: readonly { bank: PadBank; text: string }[] = [
  { bank: "cue", text: "Τα cue pads: πάτημα για μετάβαση στο cue ή, σε άδειο pad, cue στο τρέχον σημείο· Shift + pad το διαγράφει." },
  { bank: "tag", text: "Pads 1–5: ενέργεια (ηρεμία, ζέσταμα, ροή, ώθηση, αιχμή)· pads 6–8: μελωδία (υφή, μοτίβα, μελωδικό). Shift + pads 1–5: σκοτεινότητα (καθόλου έως βαθύ σκοτάδι)· Shift + pads 6–8: εγκεκριμένο, BANGER, απόφυγε." },
  { bank: "jump", text: "Πάνω σειρά: πίσω 32, 16, 8, 4 bars· κάτω σειρά: μπροστά 4, 8, 16, 32 bars, χωρίς να χάνεται το beat. Shift + pad: μέρη του track (αρχή, πρώτο μπάσο, προηγούμενο και επόμενο μέρος, επόμενο drop, επόμενο break, τελευταίο drop, τελευταίο μέρος)." },
  { bank: "status", text: "Pads 1–7: εγκεκριμένο, BANGER, απόφυγε, ρόλος γέφυρα, άνοιγμα, ανάσα, κλείσιμο. Shift + pads 1–5: βαθμολογία 1–5 για τη μετάβαση από το προηγούμενο track σε αυτό του deck· Shift + pad 6: το track του deck στο ενεργό set της Βιβλιοθήκης." },
];
