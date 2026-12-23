import { shortcutKeys } from "../components/ui/KeyboardHint";
import { SPLIT_PARTS, type LibrarySplitPart } from "./librarySplit";
import { libraryView, libraryViews } from "./libraryViews";
import { leftPanelShortcutText, rightPanelShortcutText, splitShortcutText, type PagePanels } from "./pagePanels";
import { HISTORY_KEYS, HISTORY_LABELS } from "./pageHistory";
import { PREP_KEYS, type PrepAction } from "./prepQueue";
import type { LibraryProfile } from "./prefs";
import { cuePadKeysEnabled, queueShortcuts, type ShortcutSection } from "./tagKeys";
import { visualsShortcutText } from "./visuals";

type Row = ShortcutSection["rows"][number] & { alternatives?: boolean };
type Group = { section: string; rows: Row[] };

/** `kind` picks the window's icon for the section; `place` is the screen «Εδώ» names (its title says it too). */
export type ShortcutsSection = { title: string; kind: "here" | "everywhere" | "decks"; place?: string; groups: Group[] };

export type ShortcutsContext = {
  pathname: string;
  search: string;
  profile: LibraryProfile;
  mac: boolean;
  option: string;
  hasDeckTrack: boolean;
  shownSplit: LibrarySplitPart | null;
  panels: Pick<PagePanels, "left" | "right" | "split">;
};

const PAGE_LABELS: Readonly<Record<string, string>> = {
  "/artists": "Καλλιτέχνες",
  "/canonical": "Μεταδεδομένα & καλλιτέχνες",
  "/collections": "Πηγές",
  "/dashboard": "Πίνακας",
  "/history": "Ιστορικό",
  "/live": "Ζωντανές λίστες",
  "/prep": "Γρήγορη προετοιμασία",
  "/provenance": "Προέλευση λιστών",
  "/recovery": "Πληρότητα & ανάκτηση",
  "/sets": "Χτίσιμο set",
  "/unified": "Ενοποιημένη συλλογή",
  "/where": "Πού το έχω",
};

const combo = (text: string, label: string): Row => ({ keys: shortcutKeys(text), label });
const either = (keys: string[], label: string): Row => ({ keys, label, alternatives: true });

const libraryNavigation: Group = { section: "Πλοήγηση", rows: [
  { keys: ["J"], label: "Επόμενο κομμάτι" },
  { keys: ["K"], label: "Προηγούμενο κομμάτι" },
] };

const keyWheel: Group = { section: "Τροχός Camelot με εστίαση", rows: [
  either(["←", "→"], "Προηγούμενη / επόμενη τονικότητα στον ίδιο δακτύλιο"),
  either(["↑", "↓"], "Εξωτερικός / εσωτερικός δακτύλιος"),
  either(["Home", "End"], "Μετάβαση στο 12 / 11"),
  either(["Enter", "Space"], "Επιλογή τονικότητας"),
] };

const setTracks: Group = { section: "Κομμάτια του set", rows: [
  either(["↑", "↓"], "Αλλαγή θέσης με εστίαση στη λαβή"),
  { keys: ["F2"], label: "Επεξεργασία της εστιασμένης σημείωσης μετάβασης" },
] };

const splitResize: Group = { section: "Λαβή διπλής προβολής με εστίαση", rows: [
  either(["←", "→"], "Αύξηση / μείωση πλάτους"),
  either(["Home", "End"], "Ελάχιστο / μέγιστο πλάτος"),
  { keys: ["Enter"], label: "Επαναφορά πλάτους" },
] };

const PREP_LABELS: Record<PrepAction, string> = {
  accept: "Επιβεβαίωση αρχής του bar",
  earlier: "Η αρχή του bar ένα beat νωρίτερα",
  later: "Η αρχή του bar ένα beat αργότερα",
  bass: "Το 1 στο μπάσο",
  keep: "Κράτα τα cues",
  next: "Επόμενο",
  skip: "Παράλειψη",
  deckA: "Φόρτωση στο Deck A, σε παύση",
  deckB: "Φόρτωση στο Deck B, σε παύση",
};

function prepGroup(section: string, actions: PrepAction[]): Group {
  return { section, rows: actions.map(action => combo(PREP_KEYS[action], PREP_LABELS[action])) };
}

type Provider = (context: ShortcutsContext) => ShortcutsSection[] | null;
let provided: Provider | null = null;
/** «Μία οθόνη» has keys of its own and gives them while it stands; null leaves a screen its own. The returned function takes them back. */
export function provideShortcutSections(provider: Provider): () => void {
  provided = provider;
  return () => { if (provided === provider) provided = null; };
}

/** Describe the keys in the active screen from its route and the state already used by the app. */
export function shortcutSections(context: ShortcutsContext): ShortcutsSection[] {
  const own = provided?.(context);
  if (own) return own;
  const { search, profile, mac, option, hasDeckTrack, panels } = context;
  const pathname = context.pathname.replace(/\/+$/, "") || "/";
  const inLibrary = pathname === "/library";
  const shownSplit = inLibrary ? context.shownSplit : null;
  const tagging = pathname === "/tag" || shownSplit === "tag";
  const [tagListening, ...tagGroups] = tagging ? queueShortcuts(profile, option) : [];
  const here: Group[] = [];
  let title = tagging ? SPLIT_PARTS.tag.label : PAGE_LABELS[pathname] ?? "CrateMind";

  if (inLibrary) {
    const view = libraryView(new URLSearchParams(search).get("view"), profile);
    title = view === "table" ? "Αρχεία" : libraryViews(profile).find(item => item.id === view)!.label;
    if (view === "table" && !tagging) here.push(libraryNavigation);
    if (view === "key") here.push(keyWheel);
    if (shownSplit === "tag") title += ` · ${SPLIT_PARTS.tag.label}`;
    if (shownSplit) here.push(splitResize);
    if (shownSplit === "set") {
      here.push(setTracks, { section: "Λίστα sets (επιλογή set)", rows: [
        { keys: ["F2"], label: "Μετονομασία set" },
        { keys: ["Enter"], label: "Άνοιγμα set" },
        either([mac ? "⌘-κλικ" : "Ctrl-κλικ", "Space"], "Προσθήκη / αφαίρεση από την επιλογή"),
        either(["↑", "↓"], "Μετακίνηση στη λίστα"),
      ] });
    }
  } else if (pathname === "/prep") {
    here.push(
      prepGroup("Αρχή του bar και cues", ["accept", "earlier", "later", "bass", "keep"]),
      prepGroup("Ακρόαση και πλοήγηση", ["deckA", "deckB", "skip", "next"]),
    );
  } else if (pathname === "/sets") {
    here.push(setTracks);
  }

  for (const group of tagGroups) {
    // On the DJ rating screen the deck gets an unmodified physical O before the role handler does.
    const rows = hasDeckTrack && group.section === "Ρόλος"
      ? group.rows.map(row => row.keys[0] === "O" ? { ...row, label: `${row.label} (το deck έχει προτεραιότητα)` } : row)
      : group.rows;
    here.push({ ...group, rows });
  }

  const panelRows: Row[] = [];
  if (panels.left) panelRows.push(combo(leftPanelShortcutText(mac), `Εμφάνιση / απόκρυψη ${panels.left.name}`));
  if (panels.right) panelRows.push(combo(rightPanelShortcutText(mac), `Εμφάνιση / απόκρυψη ${panels.right.name}`));
  if (panels.split) panelRows.push(combo(splitShortcutText(mac), panels.split.title));
  if (panelRows.length) here.push({ section: "Πλαϊνά panel", rows: panelRows });

  const command = mac ? "⌘" : "Ctrl+";
  const sections: ShortcutsSection[] = [
    { title: `Εδώ: ${title}`, kind: "here", place: title, groups: here },
    { title: "Παντού", kind: "everywhere", groups: [
      { section: "Αναζήτηση και πλοήγηση", rows: [
        combo(`${command}K`, "Παλέτα εντολών"),
        combo(`${command},`, "Ρυθμίσεις"),
        combo(HISTORY_KEYS(mac).back, HISTORY_LABELS.back),
        combo(HISTORY_KEYS(mac).forward, HISTORY_LABELS.forward),
      ] },
      { section: "Παράθυρα", rows: [
        combo(visualsShortcutText(mac), "Οπτικά σε όλο το παράθυρο"),
        { keys: ["?"], label: "Συντομεύσεις πληκτρολογίου" },
        { keys: ["Esc"], label: "Κλείσιμο διαλόγου" },
      ] },
    ] },
  ];

  if (hasDeckTrack) {
    const shift = mac ? "⇧" : "Shift";
    const [tagPlay, tagPads] = tagListening?.rows ?? [];
    const cues: Row[] = [
      { keys: ["I"], label: "Νέο Entry στη θέση αναπαραγωγής" },
      { keys: ["O"], label: "Νέο Exit στη θέση αναπαραγωγής" },
      { keys: ["C"], label: "Νέο Cue στη θέση αναπαραγωγής" },
    ];
    if (cuePadKeysEnabled(profile)) cues.unshift(tagPads ?? { keys: ["1–8"], label: "Μετάβαση στο cue του pad" });
    sections.push({ title: "Decks", kind: "decks", groups: [
      { section: "Ακρόαση", rows: [
        tagPlay ?? { keys: ["Space"], label: "Αναπαραγωγή / παύση" },
        { keys: ["←"], label: "Πίσω 5 δευτ." },
        { keys: ["→"], label: "Μπροστά 5 δευτ." },
        { keys: [shift, "←"], label: "Πίσω 30 δευτ." },
        { keys: [shift, "→"], label: "Μπροστά 30 δευτ." },
      ] },
      { section: "Σημεία cue", rows: cues },
    ] });
  }
  return sections;
}
