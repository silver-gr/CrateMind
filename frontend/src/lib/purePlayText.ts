// The words of «Καθαρή αναπαραγωγή στο 0%» (Settings › Decks), with the numbers read from the engine's constants.
import { HANDOVER_S, HOLD_S } from "./audio/purePlay";

const ms = (s: number) => `${Math.round(s * 1000)} ms`;
const sec = (s: number) => `${String(s).replace(".", ",")} s`;

export const PURE_PLAY_LABEL = "Καθαρή αναπαραγωγή στο 0%";
export const PURE_PLAY_HELP =
  "Με δύο decks: όσο ένα deck παίζει με pitch ακριβώς 0 (χωρίς Sync, bend ή nudge), ο ήχος βγαίνει δείγμα προς δείγμα όπως αποκωδικοποιήθηκε, " +
  "στη συχνότητα δειγματοληψίας της εξόδου, χωρίς τον αλγόριθμο time-stretch, που στο 0 μετακινεί τα transients έως 1,25 ms " +
  "και ανεβάζει ελάχιστα τους σταθερούς τόνους. " +
  `Μόλις αλλάξει το tempo αναλαμβάνει ο αλγόριθμος, με crossfade ${ms(HANDOVER_S)}· όταν το pitch γυρίσει στο 0 και μείνει εκεί ${sec(HOLD_S)}, ` +
  "ο καθαρός ήχος επιστρέφει. Loops, cues και άλματα παίζουν κανονικά.";
export const PURE_PLAY_LATER = "Η καθαρή αναπαραγωγή θα ισχύσει από την επόμενη εκκίνηση της εφαρμογής: τα decks έχουν ήδη ξεκινήσει.";
/** The facts row's «0.0%» while a deck sounds on the direct path. */
export const PURE_PLAYING_TIP = "Καθαρή αναπαραγωγή: χωρίς time-stretch, δείγμα προς δείγμα όπως αποκωδικοποιήθηκε";
