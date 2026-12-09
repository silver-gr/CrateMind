// What the UI shows per controller (top bar, Settings › Decks › Controller, the decks' FX pickers). Pure: no React
// components and no audio, so tests import it alone. The FLX4 is untried on the hardware (docs/CONTROLLER_HARDWARE_CHECKS.md).
import { CONTROLLER_NAME, FLX4, MIXTRACK, controllerFullName, type ControllerId } from "./controllers";

/** The top bar's name: null with none connected; a connected controller the shell does not name is the Mixtrack. */
export const controllerStatusName = (connected: boolean, device: ControllerId | null): { short: string; rest: string } | null =>
  (connected ? CONTROLLER_NAME[device ?? MIXTRACK] : null);

/** The six FX buttons (their switch, their rows in Settings, the picker's chips and «Βάλε στο κουμπί FX») are the Mixtrack's: hidden while the DDJ-FLX4 is connected. */
export const showsFxButtons = (desktop: boolean, device: ControllerId | null): boolean => desktop && device !== FLX4;

/**
 * Settings' controller card: its description, the intro and the note of «Ομάδες pads», and the DDJ-FLX4's help lines
 * (null for the Mixtrack and for none, exactly when `showsFxButtons` is true in the desktop app).
 */
export type ControllerCardText = { description: string; padIntro: string; padNote: string | null; help: readonly string[] | null };

const SUPPORTED = "Υποστηρίζονται δύο controllers: το Numark Mixtrack Platinum FX και το Pioneer DJ DDJ-FLX4 (το DDJ-FLX4 αδοκίμαστο ακόμη στο ίδιο το controller).";
const MIXTRACK_PAD_INTRO = "Τα τέσσερα κουμπιά πάνω από τα pads διαλέγουν τι κάνουν τα οκτώ pads κάθε deck. Τα pads στην οθόνη δείχνουν την ομάδα που είναι ενεργή και κάνουν το ίδιο με κλικ· η ομάδα αλλάζει και με δεξί κλικ σε ένα pad.";
const FLX4_PAD_INTRO = "Τα τέσσερα κουμπιά πάνω από τα pads (HOT CUE, PAD FX1, BEAT JUMP, SAMPLER) διαλέγουν τι κάνουν τα οκτώ pads κάθε deck. Τα pads του FLX4 ακολουθούν την ομάδα που δείχνει η οθόνη, και τα pads στην οθόνη κάνουν το ίδιο με κλικ· η ομάδα αλλάζει και με δεξί κλικ σε ένα pad.";
// The last two sentences are the decoder's toast (FLX4_PAD_MODE_TOAST in lib/midiFlx4.ts), written again here.
const FLX4_PAD_NOTE = "Οι ομάδες δεν είναι τα εφέ των pads ή τα άλματα σε beats του rekordbox. Με SHIFT τα κουμπιά βάζουν τα pads σε μία από τις λειτουργίες KEYBOARD, PAD FX2, BEAT LOOP ή KEY SHIFT. Αυτή η λειτουργία pads δεν κάνει τίποτα στο CrateMind. Πάτησε HOT CUE, PAD FX1, BEAT JUMP ή SAMPLER.";
const FLX4_HELP: readonly string[] = [
  "SHIFT + PLAY/PAUSE: key lock του deck. SHIFT + CUE: πάει στην αρχή του κομματιού, σε παύση.",
  "BEAT SYNC: Sync, που κρατά το deck στο tempo και στα beats του άλλου· ξανά πάτημα το σβήνει. SHIFT + BEAT SYNC: εύρος pitch (8, 16, 50%). Το παρατεταμένο πάτημα δεν κάνει τίποτα.",
  "IN: ξεκινά loop από εδώ, με το μήκος του deck· μέσα σε loop μετακινεί την αρχή του. OUT: κλείνει το loop εδώ. 4 BEAT/EXIT: loop ή έξοδος από το loop. CUE/LOOP CALL ◁ ▷: μισό ή διπλό μήκος loop. Με SHIFT δεν κάνουν τίποτα.",
  "Beat FX: ο διακόπτης CH SELECT διαλέγει το deck· στο CH1&CH2, και μέχρι να τον μετακινήσεις, τα κουμπιά δουλεύουν στο deck που έπαιξε τελευταίο. FX SELECT: επόμενο εφέ, με SHIFT προηγούμενο. BEAT ◁ ▷: μήκος σε beats, ή ο ρυθμιστής του εφέ που δεν έχει μήκος. LEVEL/DEPTH: WET. ON/OFF: ένα πάτημα ανάβει το εφέ, ξανά πάτημα το σβήνει.",
  "CFX: το FILTER του deck. HEADPHONES MIX: το CUE MIX στην οθόνη.",
  "MASTER LEVEL, HEADPHONES LEVEL και MIC LEVEL δουλεύουν μέσα στο FLX4· το CrateMind δεν τα αλλάζει και δεν τα δείχνει. Τα κουμπιά CUE των ακουστικών, SMART CFX και SMART FADER δεν κάνουν τίποτα ακόμη.",
  "Ροδέλα: γύρισμα για μετακίνηση στη λίστα, με SHIFT δέκα γραμμές τη φορά. Πάτημα: αλλάζει λίστα. SHIFT + πάτημα: παίζει την επιλογή.",
  "LOAD: φόρτωση στο deck. Κράτημα σχεδόν ένα δευτερόλεπτο: προσθήκη στο set. SHIFT + LOAD: αδειάζει το deck, αν δεν παίζει.",
];

export function controllerCardText(device: ControllerId | null): ControllerCardText {
  const description = device ? `${SUPPORTED} Συνδεδεμένο: ${controllerFullName(device)}.` : SUPPORTED;
  return device === FLX4
    ? { description, padIntro: FLX4_PAD_INTRO, padNote: FLX4_PAD_NOTE, help: FLX4_HELP }
    : { description, padIntro: MIXTRACK_PAD_INTRO, padNote: null, help: null };
}
