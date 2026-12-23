/** The keys of «Μία οθόνη» for the window «Συντομεύσεις πληκτρολογίου», in place of those of today's screens (lib/shortcuts.ts). */
import { shortcutKeys } from "../components/ui/KeyboardHint";
import { PREP_PATH } from "../lib/prepQueue";
import type { ShortcutsContext, ShortcutsSection } from "../lib/shortcuts";
import { queueShortcuts } from "../lib/tagKeys";
import { visualsShortcutText } from "../lib/visuals";

type Group = ShortcutsSection["groups"][number];
type Row = Group["rows"][number];

const combo = (text: string, label: string): Row => ({ keys: shortcutKeys(text), label });
const either = (keys: string[], label: string): Row => ({ keys, label, alternatives: true });

/** Today's rating keys on the current row. ⌥ always rates and a plain key only while both decks are empty; M is free here, and T is new. */
function ratingGroups({ profile, option }: ShortcutsContext): Group[] {
  return queueShortcuts(profile, option).slice(1, -1).map(({ section, rows }) => {
    const own = rows.filter(({ keys }) => !keys.includes("M") && !keys.includes(option));
    if (section === "Κατάσταση") own.unshift({ keys: ["T"], label: "δοκιμή" });
    return { section: `${section} της γραμμής`, rows: own.map(({ keys, label }, at) => ({
      keys: [option, ...keys], label: label.replace(/ \(μόνο όσο [^)]*\)$/, "") + (at ? "" : ` (με άδεια decks και χωρίς ${option})`),
    })) };
  });
}

/** Null where today's text holds: «Γρήγορη προετοιμασία» is a window with keys of its own. */
export function oneShortcutSections(context: ShortcutsContext): ShortcutsSection[] | null {
  const { pathname, mac, hasDeckTrack } = context;
  if (pathname === PREP_PATH) return null;
  const command = mac ? "⌘" : "Ctrl+", alt = mac ? "⌥" : "Alt+", shift = mac ? "⇧" : "Shift+";
  return [
    { title: "Εδώ: Μία οθόνη", kind: "here", place: "Μία οθόνη", groups: [
      { section: "Λίστα και set", rows: [
        either(["J", "K"], "Επόμενη / προηγούμενη γραμμή"),
        either(["↓", "↑"], "Επόμενη / προηγούμενη γραμμή, στη λίστα"),
        either(["Home", "End"], "Πρώτη / τελευταία γραμμή"),
        { keys: ["Enter"], label: "Άνοιγμα / κλείσιμο της γραμμής" },
        { keys: ["Space"], label: "Ακρόαση της γραμμής (με άδεια decks)" },
        { keys: ["S"], label: "Προσθήκη στο set" },
        combo(`${alt}S`, "Προσθήκη στο set, και όσο γράφεις στην αναζήτηση"),
        combo(`${command}\\`, "Άνοιγμα / κλείσιμο του set"),
      ] },
      { section: "Τι δείχνει η λίστα", rows: [
        { keys: ["/"], label: "Αναζήτηση" },
        combo(`${command}K`, "Αναζήτηση· ξανά: παλέτα εντολών"),
        { keys: ["G"], label: "Συλλογή, crates, sets και έτοιμες λίστες" },
        { keys: ["N"], label: "Σειρά: τι μπαίνει μετά" },
        combo(`${command}[`, "Προηγούμενη λίστα"),
        combo(`${command}]`, "Επόμενη λίστα"),
      ] },
      ...ratingGroups(context),
    ] },
    { title: "Παντού", kind: "everywhere", groups: [{ section: "Παράθυρα", rows: [
      combo(`${command},`, "Ρυθμίσεις"),
      combo(visualsShortcutText(mac), "Οπτικά σε όλο το παράθυρο"),
      { keys: ["?"], label: "Συντομεύσεις πληκτρολογίου" },
      { keys: ["Esc"], label: "Κλείσιμο διαλόγου" },
    ] }] },
    { title: "Decks", kind: "decks", groups: [
      { section: "Φόρτωση της τρέχουσας γραμμής", rows: [combo(`${command}1`, "Στο Deck A"), combo(`${command}2`, "Στο Deck B")] },
      ...(hasDeckTrack ? [
        { section: "Ακρόαση", rows: [
          { keys: ["Space"], label: "Αναπαραγωγή / παύση" },
          either(["←", "→"], "Πίσω / μπροστά 5 δευτ."),
          combo(`${shift}←`, "Πίσω 30 δευτ."),
          combo(`${shift}→`, "Μπροστά 30 δευτ."),
        ] },
        { section: "Σημεία cue", rows: [
          { keys: ["1–8"], label: "Μετάβαση στο cue του pad" },
          { keys: ["I"], label: "Νέο Entry στη θέση αναπαραγωγής" },
          { keys: ["O"], label: "Νέο Exit στη θέση αναπαραγωγής" },
          { keys: ["C"], label: "Νέο Cue στη θέση αναπαραγωγής" },
        ] },
      ] : []),
    ] },
  ];
}
