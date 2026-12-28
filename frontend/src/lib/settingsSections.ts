/** Settings window navigation: the toolbar's sections, the groups inside them that links land on, and the search. */
import { COLOR_PALETTES } from "./colorPalette";

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "decks"
  | "audio"
  | "library"
  | "metadata"
  | "system";

export interface SettingsSection {
  id: SettingsSectionId;
  /** Short: it sits under an icon in the toolbar. */
  label: string;
  /** Extra search words: the settings the section holds. */
  keywords: string;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    id: "general",
    label: "Γενικά",
    keywords: "προφίλ χρήσης dj μουσικοθεραπεία προεπιλεγμένη ουρά χαρακτηρισμός tracks tagging μορφή κλειδιού camelot επιβεβαίωση export προτάσεις από τον ήχο πρόταση αξιολόγησης σκοτεινότητα βοήθεια πρώτα βήματα οδηγός automix τύποι μετάβασης λεξικό όρων συμβουλές ξενάγηση διαδραστικός οδηγός νέων χαρακτηριστικών τελευταία εργασία κατάσταση αποτέλεσμα ενημέρωση ενημερώσεις αυτόματος έλεγχος λήψη σχετικά έκδοση ιστορικό εκδόσεων άδεια συντελεστές αρχείο καταγραφής logs σφάλμα αναφορά προβλήματος",
  },
  {
    id: "appearance",
    label: "Εμφάνιση",
    // Include each visible choice so a search can land on the palette row from another section.
    keywords: COLOR_PALETTES.map(p => p.label).join(" ") + " χρωματική παλέτα παλέτες θέμα νυχτερινό κενό ηλιακό φως night solar φόντο πυκνότητα μειωμένη κίνηση σύμπτυξη πλαϊνής μπάρας κυματομορφή κυματομορφές μεταφοράς χρώματα συχνότητες θέση decks eq μέρη του track μέρη κομματιού στήλες αρχείων πίνακας ζώνες μπάρα αριθμός ενέργεια σκοτεινότητα μελωδία φράσεις φράση γραμμή φράσεων επισήμανση μερών αρίθμηση bars ανά φράση συνεχής μέρη του track milkdrop projectm presets οπτικά χρόνος ανά preset ρυθμός καρέ fps ανάλυση αγαπημένα διαφάνεια διάφανο διαφανές see-through επιφάνεια εργασίας κάρτες επάνω μπάρα ολόκληρα tracks κορυφή κυλιόμενες decks στην κορυφή",
  },
  {
    id: "decks",
    label: "Decks",
    keywords: "σημείο εκκίνησης αρχή αρχείου πρώτο cue πρώτο beat φόρτωση μηδενισμός eq filter φίλτρο fx στη φόρτωση ανάλυση mixer crossfader καμπύλη ομαλό απότομο ανενεργό εύρος pitch fader tempo αυτόματη αναπαραγωγή επιλογής προτεινόμενα cues δομή pads γρήγορη βαθμολογία ενέργεια σκοτεινότητα προτάσεις επόμενου track επόμενο controller midi jog nudge bend κουμπιά fx εφέ hpf lpf flanger echo reverb phaser επαναφορά μηνύματα χωρίς αντιστοίχιση καταγραφή όλων των μηνυμάτων παύσεις και εκκινήσεις των decks βοηθός σημείου μίξης σημείο μίξης ξεκίνα drop cue για drop ενέργειες στο τέλος του μέρους άλμα παύση ξεκίνα μαζί shift cue pad συντομεύσεις μετρητής φράσεων sync φράσης φράση loop μέρους σημεία που προτείνονται cue πριν το drop pad 7 ένδειξη μέρους θέση στη φράση τι προτείνουν τα pads μέρη του track σημεία μίξης flx4 ddj pioneer beat fx drops που μαθαίνουν μάθηση απαντήσεις είναι drop μοντέλο",
  },
  {
    id: "audio",
    label: "Ήχος",
    keywords: "ένταση ακρόασης auto gain audio limiter maximizer οροφή lufs plugin vst3 master εγγραφή set wav aac καταγραφή μίξης απολογισμός ιστορικό decks",
  },
  {
    id: "library",
    label: "Συλλογή",
    keywords: "βιβλιοθήκη φάκελος φάκελοι μουσικής library roots αντιστοίχιση συσκευή εύρος bpm σάρωση scan έλεγχος αλλαγών πλήρης υποφάκελος υποφάκελοι παράλειψη παραλείπονται skip εξαίρεση fingerprint fpcalc διπλότυπα μετακινημένα αφαίρεση tracks κομμάτια που λείπουν σβήσιμο διαγραφή ανενεργός αντίγραφο μουσικής backup εφεδρικό δίσκος mirror επαλήθευση αντιγραφή ανάλυση επανανάλυση bpm key τονικότητα εύρος ffmpeg ffprobe consensus διαφορές beatgrid djay traktor import εισαγωγή αφαίρεση llm ai τεχνητή νοημοσύνη μοντέλο endpoint διεύθυνση κλειδί api key effort σκέψη openai έρευνα καλλιτεχνών δοκιμή σύνδεσης γραπτός απολογισμός μίξης ασκήσεις tempo δομή ένταση lufs ποιότητα αρχείου παρόμοιος ήχος οικογένειες ήχου κυματομορφές λίστας fingerprints μεταφορά πλήρης συλλογή άλλη συσκευή ανταλλαγή",
  },
  {
    id: "metadata",
    label: "Metadata",
    keywords: "καθαρά ονόματα καθαρισμός ονομάτων καλλιτέχνης τίτλος σίγουρα για ματιά για απόφαση χωρίς καλλιτέχνη δική σου διόρθωση άλλαξαν διακόπτης ενημέρωση ονομάτων tags λεξιλόγιο λεξιλόγια κατηγορίες τιμές πολλαπλή επιλογή παλιά πεδία μετατροπή αντιγραφή ένταση ενέργεια διάλειμμα χαρακτήρας ρόλος μετάβασης γέφυρα",
  },
  {
    id: "system",
    label: "Σύστημα",
    keywords: "backup αντίγραφο αντίγραφα ασφαλείας κρατιούνται επαναφορά επαναφέρω ημέρες μέρες χώρος json εξαγωγή metadata διαδρομές output φάκελος εξαγωγών εγγραφών αλλαγή φακέλου βάση δεδομένων now playing stream streaming obs τίτλος track που παίζει εργαλεία δοκιμών developer προγραμματιστή ακουστικά έξοδος mixtrack διαγνωστικό osc udp θύρα οπτικά φωτισμός resolume touchdesigner",
  },
];

/**
 * A group inside a section. Its id is also an older section id, so `?section=scan` (and every link written before the
 * window) opens «Συλλογή» on its «Σάρωση» group.
 */
export interface SettingsAnchor {
  id: string;
  section: SettingsSectionId;
  /** The group's heading, as the window shows it. */
  label: string;
  /** A card that opens at a press (components/settings/SettingsTile.tsx): landing on it opens it. */
  fold?: boolean;
}

export const SETTINGS_ANCHORS: readonly SettingsAnchor[] = [
  { id: "waveforms", section: "appearance", label: "Κυματομορφές" },
  { id: "milkdrop", section: "appearance", label: "MilkDrop" },
  { id: "controller", section: "decks", label: "Controller" },
  { id: "playback", section: "audio", label: "Ένταση ακρόασης" },
  { id: "recording", section: "audio", label: "Εγγραφή" },
  { id: "folders", section: "library", label: "Φάκελοι μουσικής" },
  { id: "scan", section: "library", label: "Σάρωση" },
  { id: "bpm-key", section: "library", label: "Ανάλυση αρχείων ήχου" },
  { id: "djay", section: "library", label: "Εισαγωγή από djay Pro", fold: true },
  { id: "traktor", section: "library", label: "Εισαγωγή από Traktor", fold: true },
  { id: "llm", section: "library", label: "Μοντέλο AI", fold: true },
  { id: "mirror", section: "library", label: "Αντίγραφο μουσικής", fold: true },
  { id: "removal", section: "library", label: "Αφαίρεση από τη συλλογή" },
  { id: "exchange", section: "library", label: "Μεταφορά πλήρους συλλογής" },
  { id: "names", section: "metadata", label: "Καθαρά ονόματα" },
  { id: "vocabularies", section: "metadata", label: "Λεξιλόγια" },
  { id: "old-fields", section: "metadata", label: "Παλιά πεδία" },
  { id: "backup", section: "system", label: "Αντίγραφα ασφαλείας" },
  { id: "status", section: "general", label: "Τελευταία εργασία" },
  { id: "updates", section: "general", label: "Ενημερώσεις" },
  { id: "now-playing", section: "system", label: "Now playing για streams" },
  { id: "osc-out", section: "system", label: "Έξοδος OSC" },
  { id: "test-tools", section: "system", label: "Εργαλεία δοκιμών" },
  { id: "deck-cues", section: "decks", label: "Cues και βαθμολογία" },
  { id: "deck-mixer", section: "decks", label: "Mixer" },
  { id: "deck-play", section: "decks", label: "Αναπαραγωγή" },
];

/** The DOM id of a group, for links and scrolling. */
export function anchorDomId(anchor: string): string {
  return `settings-${anchor}`;
}

export const jobStatusHref = (id: number) => `/settings?section=status:${id}`;

export function settingsJobId(target: string | null): number | undefined {
  const id = Number(target?.match(/^status:([1-9]\d*)$/)?.[1]);
  return Number.isSafeInteger(id) ? id : undefined;
}

/** What `?section=` asks for: a section, or an older id (now a group) and the section that holds it. */
export function resolveSettingsTarget(requested: string | null): { section: SettingsSectionId | null; anchor: string | null } {
  if (!requested) return { section: null, anchor: null };
  if (settingsJobId(requested) !== undefined) requested = "status";
  if (requested === "analysis") requested = "bpm-key";  // a section of its own until 2026-12-22, now a group of «Συλλογή»
  const section = SETTINGS_SECTIONS.find(item => item.id === requested);
  if (section) return { section: section.id, anchor: null };
  const anchor = SETTINGS_ANCHORS.find(item => item.id === requested);
  return anchor ? { section: anchor.section, anchor: anchor.id } : { section: null, anchor: null };
}

/** Case- and accent-insensitive text for search: «Εμφάνιση» and «εμφανιση» match, and ς equals σ. */
export function normalizeSearch(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ς/g, "σ").trim();
}

function words(query: string): string[] {
  return normalizeSearch(query).split(/\s+/).filter(Boolean);
}

function hasEvery(text: string, terms: string[]): boolean {
  const haystack = normalizeSearch(text);
  return terms.every(term => haystack.includes(term));
}

/** Sections whose label, group headings or keywords contain every word of the query. */
export function matchSettingsSections<T extends SettingsSection>(sections: readonly T[], query: string): T[] {
  const terms = words(query);
  if (terms.length === 0) return [...sections];
  const hits = sections.filter(section => {
    const groups = SETTINGS_ANCHORS.filter(anchor => anchor.section === section.id).map(anchor => anchor.label).join(" ");
    return hasEvery(`${section.label} ${groups} ${section.keywords}`, terms);
  });
  // A section the query names comes first, then one with a group it names: «ήχος» opens «Ήχος» and «ανάλυση» opens
  // «Συλλογή» (its «Ανάλυση αρχείων ήχου»), not a section that only holds such a setting.
  const rank = (section: T) => hasEvery(section.label, terms) ? 0
    : SETTINGS_ANCHORS.some(anchor => anchor.section === section.id && hasEvery(anchor.label, terms)) ? 1 : 2;
  return hits.map(section => ({ section, rank: rank(section) })).sort((a, b) => a.rank - b.rank).map(hit => hit.section);
}

/** The group of `section` whose heading holds every word of the query, for search to scroll to; null when none does. */
export function matchSettingsAnchor(section: SettingsSectionId, query: string): SettingsAnchor | null {
  const terms = words(query);
  if (terms.length === 0) return null;
  return SETTINGS_ANCHORS.find(anchor => anchor.section === section && hasEvery(anchor.label, terms)) ?? null;
}

/** What the search scrolls to inside the open section: the first card whose heading holds every word of the query, else
 *  the first row whose text does (its label, its help, its choices); null when neither does (a section found only by its
 *  extra search words). The texts are the section's own, as shown. */
export function pickSettingsTarget(headings: readonly string[], rows: readonly string[], query: string): { kind: "heading" | "row"; index: number } | null {
  const terms = words(query);
  if (terms.length === 0) return null;
  const heading = headings.findIndex(text => hasEvery(text, terms));
  if (heading >= 0) return { kind: "heading", index: heading };
  const row = rows.findIndex(text => hasEvery(text, terms));
  return row >= 0 ? { kind: "row", index: row } : null;
}
