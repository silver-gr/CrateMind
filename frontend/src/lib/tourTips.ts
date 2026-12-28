/**
 * The tips of «Τι νέο»: TOUR_TIPS for 1.0, TOUR_TIPS_1_1, TOUR_TIPS_1_2 and TOUR_TIPS_1_4 (1.3 and 1.4 together), one list per tour (TOUR_LISTS, by lib/tour.ts TOUR_ORDER).
 * Tip ids are unique across the lists, so a seen list and a walk can hold either tour's.
 *
 * «Τι νέο στην 1.0»: the 28 tips, in registry order (the ambient priority and the window's order). Pure data: the
 * coach (components/TourCoach.tsx) shows them ambiently and walks them, the window (components/WhatsNewDialog.tsx)
 * lists them. Every anchor's `text` occurs in its `file` and every label a body quotes exists in the source
 * (tests/tourTips.test.ts), so a renamed control fails the test before a tip points at nothing.
 */
import { TOUR_ID, type TourAnchor, type TourTarget, type TourTip } from "./tour";

const SET_MENU: TourAnchor = { selector: '[data-tour="set-menu"]', file: "components/SetActions.tsx", text: 'data-tour="set-menu"' };
const FACTS_ROW: TourAnchor = { selector: "[data-deck-facts-row], [data-deck-spine]", file: "components/DeckViewSlot.tsx", text: "data-deck-facts-row" };
const FACTS_HALF: TourAnchor = { selector: "[data-deck-facts-half], [data-deck-display]", file: "components/DeckFacts.tsx", text: "data-deck-facts-half" };
const VIEW = (id: string): TourAnchor => ({
  selector: `[data-tour="view-${id}"]`, file: "components/library/LibraryViewSwitch.tsx", text: "`view-${id}`",
});

/** A switch closed in Settings: the bubble's one button leads there. */
const toSettings = (target: string, ...rows: string[]): { show: TourTarget; action: { label: string; target: TourTarget } } => {
  const to: TourTarget = rows.length ? { kind: "settings", target, rows } : { kind: "settings", target };
  return { show: to, action: { label: "Στις Ρυθμίσεις", target: to } };
};

export const TOUR_TIPS: readonly TourTip[] = [
  // ── «Μετά την ενημέρωση» ─────────────────────────────────────────────
  {
    id: "analysis", group: "start",
    title: "Τρέξε μία ανάλυση",
    body: "Η ποιότητα αρχείων, ο παρόμοιος ήχος, οι οικογένειες και οι κυματομορφές λίστας γεμίζουν με ένα «Ανάλυση · μόνο νέα», που διαβάζει κάθε αρχείο μία φορά. Σταματά όποτε θες και περιμένει όσο παίζεις με δύο decks.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-tour="analysis-waiting"]', file: "components/layout/TopBar.tsx", text: 'data-tour="analysis-waiting"' },
    show: { kind: "settings", target: "bpm-key" },
  },
  {
    id: "defaults", group: "start",
    title: "Τι άνοιξε μόνο του",
    body: "Φαίνονται χωρίς να ανοίξεις κάτι: τα μέρη και οι φράσεις στα decks, το chip οικογένειας ήχου στην κάρτα του κομματιού και, στο προφίλ DJ, το chip ποιότητας αρχείου και η πρόταση «Σκοτεινότητα» στα αβαθμολόγητα. Τα υπόλοιπα είναι μενού, προβολές ή διακόπτες, κλειστοί μέχρι να τους ανοίξεις.",
    ambient: false,
  },

  // ── «Αρχεία» ─────────────────────────────────────────────────────────
  {
    id: "quality", group: "library",
    title: "Ποιότητα αρχείων",
    body: "Η ανάλυση βλέπει πού σταματούν τα πρίμα: ένα «320 kbps» που κόβεται στα 16 kHz φτιάχτηκε από χειρότερη πηγή και ακούγεται θαμπό σε μεγάλο ηχοσύστημα. Η «Λίστα αντικατάστασης» βάζει πρώτα τα bangers, τα εγκεκριμένα και όσα έπαιξες πρόσφατα.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-fact="quality"]:not([data-quality="unknown"])', file: "components/MeasuredFacts.tsx", text: 'data-fact="quality"' },
    fallback: VIEW("replace"),
    show: { kind: "go", path: "/library", view: "replace" },
    action: { label: "Άνοιξε τη λίστα", target: { kind: "go", path: "/library", view: "replace" } },
  },
  {
    id: "similar-sound", group: "library",
    title: "Παρόμοιος ήχος",
    body: "Το κουμπί με το αυτί, στην κάρτα του κομματιού, ανοίγει τα 12 της συλλογής που ακούγονται πιο κοντά σε αυτό, σε ηχόχρωμα και groove. Από το μενού της στήλης «Track», το «Ταξινόμηση κατά ήχο» βάζει όλη τη λίστα σε αυτή τη σειρά.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-tour="similar-sound"]', file: "components/ProfileEditor.tsx", text: 'data-tour="similar-sound"' },
    show: { kind: "go", path: "/library" },
  },
  {
    id: "families", group: "library",
    title: "Οικογένειες ήχου",
    body: "Η συλλογή χωρισμένη σε ομάδες κομματιών που ακούγονται παρόμοια, με όνομα από υποείδος, tempo και χαρακτήρα. Το chip στην κάρτα λέει σε ποια ανήκει το κομμάτι και φέρνει τα υπόλοιπά της.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-sound-family]", file: "components/SoundFamilyChip.tsx", text: "data-sound-family" },
    fallback: VIEW("families"),
    show: { kind: "go", path: "/library", view: "families" },
    action: { label: "Δες τις οικογένειες", target: { kind: "go", path: "/library", view: "families" } },
  },
  {
    id: "gaps", group: "library", profile: "dj",
    title: "Κενά και στατιστικά",
    body: "Το «Κενά» μετρά τα κομμάτια που μπορείς να παίξεις ανά key × tempo και ενέργεια × υποείδος και δείχνει πού είσαι αδύναμος δίπλα σε αυτά που παίζεις. Το «Στατιστικά» διαβάζει το ιστορικό: τι παίζεις πραγματικά και πώς κινείσαι σε key και tempo.",
    ambient: true, where: { path: "/library" },
    anchor: VIEW("gaps"),
    show: { kind: "go", path: "/library", view: "gaps" },
  },
  {
    id: "ask", group: "library", profile: "dj",
    title: "Ρώτα τη συλλογή",
    body: "Γράψε στην αναζήτηση τι θες με απλά λόγια, όπως «σκοτεινά γύρω στα 148 σε 8A που δεν έπαιξα τον τελευταίο μήνα». Η πρώτη πρόταση, «Κατάλαβα:», το δείχνει ως φίλτρα και τρέχει μόνο αν τη διαλέξεις.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-library-search]", file: "pages/Library.tsx", text: "data-library-search=" },
    show: { kind: "go", path: "/library", view: "table" },
  },
  {
    id: "list-wave", group: "library",
    title: "Κυματομορφή στη λίστα",
    body: "Η στήλη «Κυματομορφή» δείχνει κάθε κομμάτι με τα μέρη του σε χρώματα· η «Ποιότητα» ανοίγει από τις «Στήλες». Ένα κλικ στην κυματομορφή παίζει το κομμάτι από εκεί, ή το φορτώνει σε παύση στο άλλο deck όταν ήδη παίζει ένα.",
    ambient: true, where: { path: "/library", view: "table" },
    anchor: { selector: "[data-head-tools]", file: "components/TrackTable.tsx", text: "data-head-tools" },
    show: { kind: "go", path: "/library", view: "table" },
  },
  {
    id: "rating-hints", group: "library", profile: "dj",
    title: "Πρόταση σκοτεινότητας",
    body: "Το διακεκομμένο περίγραμμα είναι πρόταση από κομμάτια με παρόμοιο ήχο που έχεις ήδη βαθμολογήσει. Δεν γράφεται τίποτα μέχρι να πατήσεις εσύ μια ζώνη.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-hint]", file: "components/ui/BandMeter.tsx", text: "data-hint=" },
    show: { kind: "go", path: "/library" },
  },
  {
    id: "palette", group: "library",
    title: "Παλέτα: κομμάτια και εντολές",
    body: "Το ⌘K (Ctrl+K) βρίσκει πλέον και κομμάτια: Enter τα ανοίγει, ⌥1 / ⌥2 (Alt+1 / Alt+2) τα φορτώνει στα decks, Tab δείχνει τι άλλο γίνεται. Δέχεται και εντολές όπως «sync A», «loop B» ή «επόμενο από το set».",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-tour="palette"]', file: "components/layout/NavBar.tsx", text: 'data-tour="palette"' },
    needsAnchor: false,
    show: { kind: "stay" },
    action: { label: "Άνοιξέ την", target: { kind: "palette" } },
  },

  // ── «Sets» ───────────────────────────────────────────────────────────
  {
    id: "auto-set", group: "sets", profile: "dj",
    title: "Αυτόματο set, καλύτερη σειρά",
    body: "Στο «…»: το «Αυτόματο set…» σχεδιάζει νέο set από ένα πρώτο κομμάτι, για τη διάρκεια και την καμπύλη ενέργειας που διαλέγεις. Το «Βελτίωση σειράς…» προτείνει καλύτερη σειρά για το ανοιχτό set και την αποθηκεύει ως νέο.",
    ambient: true, where: { path: "/sets" },
    anchor: SET_MENU,
    show: { kind: "go", path: "/sets" },
  },
  {
    id: "automix", group: "sets",
    title: "Αυτόματη μίξη χωρίς set",
    body: "Με δεξί κλικ σε επιλογή ή σε crate στα «Crates» της στήλης του set, το «Αυτόματη μίξη…» παίζει τη λίστα στα δύο decks. Το «Απλή αναπαραγωγή» παίζει κάθε κομμάτι ολόκληρο στο tempo του, με σύντομο fade.",
    ambient: true, where: { path: "/library", view: "table" },
    anchor: { selector: '[data-tour="library-crates"]', file: "components/library/LibraryCrates.tsx", text: 'data-tour="library-crates"' },
    fallback: { selector: "[data-bulk-bar]", file: "pages/Library.tsx", text: "data-bulk-bar" },
    show: { kind: "go", path: "/library", view: "table", pane: "crates" },
  },
  {
    id: "set-clock", group: "sets",
    title: "Ρολόι βραδιάς",
    body: "Δώσε ώρα έναρξης και κάθε γραμμή του set δείχνει τι ώρα ξεκινά, με το «Τέλος set» στο τέλος. Όσο παίζεις το set, η γραμμή που παίζει λέει αν είσαι «πίσω», «μπροστά» ή «στην ώρα».",
    ambient: true, where: { path: "/sets" },
    anchor: { selector: "[data-set-clock]", file: "components/SetClockPanel.tsx", text: "data-set-clock" },
    show: { kind: "go", path: "/sets" },
  },

  // ── «Πριν από το gig» ────────────────────────────────────────────────
  {
    id: "prep", group: "gig", profile: "dj",
    title: "Γρήγορη προετοιμασία",
    body: "Περνά ένα set ή μια επιλογή κομμάτι-κομμάτι και λέει τι λείπει: ελεγμένη αρχή του bar και προτεινόμενα cues, με ένα πλήκτρο ανά διόρθωση. Το «Κράτα τα cues όλης της λίστας…» τα αποθηκεύει μαζικά σε άδεια pads 5–8, ποτέ πάνω σε δικό σου cue.",
    ambient: true, where: { path: "/sets" },
    anchor: SET_MENU,
    show: { kind: "go", path: "/sets" },
    action: { label: "Άνοιξέ τη", target: { kind: "prep" } },
  },
  {
    id: "gig-prep", group: "gig",
    title: "Προετοιμασία gig και Rekordbox",
    body: "Το «Προετοιμασία gig…» ελέγχει κάθε κομμάτι του set (αρχείο, grid, cue, ένταση) και αντιγράφει το set σε φάκελο ή USB, με επαλήθευση κάθε αντιγράφου. Στο «Εξαγωγή» υπάρχει και «Rekordbox (XML)», που δεν έχει δοκιμαστεί ακόμα σε Rekordbox ή CDJ.",
    ambient: true, where: { path: "/sets" },
    anchor: SET_MENU,
    show: { kind: "go", path: "/sets" },
  },
  {
    id: "mirror", group: "gig", desktop: true,
    title: "Αντίγραφο μουσικής",
    body: "Μονόδρομο αντίγραφο των φακέλων μουσικής σε άλλον δίσκο: αντιγράφει ό,τι είναι νέο ή άλλαξε, και η «Επαλήθευση» συγκρίνει μετά κάθε αρχείο με το πρωτότυπο. Από το αντίγραφο δεν σβήνεται ποτέ τίποτα.",
    ambient: true, where: { path: "/library" },
    ...toSettings("mirror"),
  },

  // ── «Decks» ──────────────────────────────────────────────────────────
  {
    id: "wave-options", group: "decks",
    title: "Ζουμ, playhead, χρώματα μερών",
    body: "Το κουμπί «Ρυθμίσεις κυματομορφών», κάτω από τις κυματομορφές, έχει ζουμ (2 ως 32 bars), θέση playhead στο 1/3 ή στο 1/4, χρώμα στα μέρη του κομματιού, αρίθμηση bars ανά φράση και την «Επισήμανση μερών».",
    ambient: true, area: "decks",
    anchor: { selector: 'button[aria-label="Ρυθμίσεις κυματομορφών"]', file: "components/WaveViewMenu.tsx", text: 'aria-label="Ρυθμίσεις κυματομορφών"' },
    when: f => f.loaded.A || f.loaded.B,
    show: { kind: "stay" },
  },
  {
    id: "part-loop-sync", group: "decks",
    title: "Loop στο μέρος, Sync φράσης",
    body: "Στο μενού του deck (δεξί κλικ): το «Loop στο μέρος» κάνει loop ολόκληρο το μέρος που παίζει, και το «Sync φράσης» φέρνει την επόμενη αλλαγή μέρους μαζί με του άλλου deck. Όπου κάτι δεν γίνεται, το μενού γράφει τον λόγο.",
    ambient: true, area: "decks",
    anchor: FACTS_HALF,
    when: f => f.loaded.A && f.loaded.B,
    show: { kind: "stay" },
  },
  {
    id: "key-shift", group: "decks",
    title: "Τονικότητα ±2 ημιτόνια",
    body: "Όταν τα keys των δύο decks δεν δένουν, το chip δίπλα στο key προτείνει τη μικρότερη μετατόπιση που ταιριάζει. Όλες οι επιλογές (±1, ±2, με key lock) είναι στο μενού του deck, «Τονικότητα», και μηδενίζουν σε κάθε νέα φόρτωση.",
    ambient: true, area: "decks",
    anchor: { selector: "[data-key-shift-offer]", file: "components/DeckFacts.tsx", text: "data-key-shift-offer" },
    fallback: FACTS_HALF,
    show: { kind: "stay" },
  },
  {
    id: "mix-helpers", group: "decks",
    title: "Δύο βοηθοί μίξης",
    body: "Κλειστοί στις Ρυθμίσεις › Decks › «Mixer»: ο «Μετρητής φράσεων» δείχνει το μέρος και το bar κάθε deck και αν αλλάζουν μέρος μαζί. Ο «Βοηθός σημείου μίξης» μετρά αντίστροφα για να πέσει το επόμενο drop στον στόχο του deck που παίζει, και με ένα κλικ στον στόχο περνάς στην επόμενη έξοδο.",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => f.loaded.A && f.loaded.B && (!f.prefs.phraseMeter || !f.prefs.mixPointHelper),
    ...toSettings("deck-mixer", "Βοηθός σημείου μίξης", "Μετρητής φράσεων"),
  },
  {
    id: "pre-trigger", group: "decks",
    title: "Ενέργειες στο τέλος μέρους",
    body: "Με τον διακόπτη «Ενέργειες στο τέλος του μέρους» βάζεις σε αναμονή άλμα, παύση ή loop, και εκτελείται πάνω στο beat μόλις τελειώσει το μέρος που παίζει. Shift + κλικ σε σημάδι μέρους ή σε cue pad, ή από το μενού του deck «Στο τέλος του μέρους».",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => (f.loaded.A || f.loaded.B) && !f.prefs.preTrigger,
    ...toSettings("deck-mixer", "Ενέργειες στο τέλος του μέρους"),
  },
  {
    id: "next-up", group: "decks",
    title: "Προτάσεις επόμενου track",
    body: "Μια σειρά κάτω από τα στοιχεία των decks με τις τρεις καλύτερες προτάσεις για το deck που δεν παίζει, και ένα κλικ φορτώνει την καθεμία σε παύση. Είναι κλειστή και εμφανίζεται μόνο σε παράθυρο με αρκετό ύψος.",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => (f.loaded.A || f.loaded.B) && !f.prefs.deckNextUp,
    ...toSettings("deck-cues", "Προτάσεις επόμενου track στα decks"),
  },
  {
    id: "filter-fx", group: "decks",
    title: "FILTER με εφέ, νέα εφέ",
    body: "Το FILTER μπορεί να φέρνει μαζί echo ή reverb, πιο δυνατά όσο το γυρνάς, και ορίζεται ανά deck στο «Mixer». Στη λίστα εφέ μπήκαν το «Shepard Tone» και το «Elastic Echo».",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => (f.loaded.A || f.loaded.B) && f.prefs.filterFxA === "none" && f.prefs.filterFxB === "none",
    ...toSettings("deck-mixer", "FILTER με εφέ"),
  },
  {
    id: "pure-play", group: "decks",
    title: "Καθαρή αναπαραγωγή στο 0%",
    body: "Με τον διακόπτη ανοιχτό, στο 0% pitch το deck παίζει τον ήχο του αρχείου δείγμα προς δείγμα, χωρίς το time-stretch, που ακόμα και στο 0% τον πειράζει ελάχιστα. Το «0.0%» γίνεται κυανό όσο ισχύει, και μόλις κουνήσεις το tempo το deck γυρίζει μόνο του στο time-stretch.",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => (f.loaded.A || f.loaded.B) && !f.prefs.purePlay,
    ...toSettings("deck-play", "Καθαρή αναπαραγωγή στο 0%"),
  },
  {
    id: "controller", group: "decks", desktop: true,
    title: "Shift στο controller",
    body: "Shift + Sync πατά το «Sync φράσης» και Shift + AUTO LOOP κάνει loop στο μέρος που παίζει. Ακολουθούν τον χάρτη του Mixxx για το Mixtrack και δεν έχουν επιβεβαιωθεί ακόμα στη συσκευή.",
    ambient: false,
    show: { kind: "settings", target: "controller" },
  },

  // ── «Μετά το set / stream» ───────────────────────────────────────────
  {
    id: "rec-report", group: "after",
    title: "Αναφορά ηχογράφησης",
    body: "Μετρά μια έτοιμη ηχογράφηση: ένταση στον χρόνο, άλματα έντασης από κομμάτι σε κομμάτι και σημεία κολλημένα στον limiter, όπου δηλαδή έσπρωχνες πιο δυνατά απ' όσο χωράει. Μόνο διαβάζει το αρχείο, περίπου ένα τέταρτο του δευτερολέπτου ανά λεπτό ηχογράφησης.",
    ambient: true, where: { path: "/history" },
    anchor: { selector: "[data-recording-review]", file: "pages/PlayHistory.tsx", text: "data-recording-review" },
    show: { kind: "go", path: "/history" },
  },
  {
    id: "youtube", group: "after",
    title: "Πακέτο για YouTube",
    body: "Για κάθε ηχογράφηση: λίστα κεφαλαίων με τον χρόνο κάθε κομματιού από το ιστορικό, και MP4 με σταθερή εικόνα πάνω στον ήχο της ηχογράφησης. Τίποτα δεν ανεβαίνει πουθενά.",
    ambient: true, where: { path: "/history" },
    anchor: { selector: '[data-tour="youtube-pack"]', file: "pages/PlayHistory.tsx", text: 'data-tour="youtube-pack"' },
    when: f => f.recorded || f.has("[data-recording-review]"),
    show: { kind: "go", path: "/history" },
  },
  {
    id: "stream", group: "after",
    title: "Stream και οπτικά",
    body: "Το «Οπτικά» (⌘⇧O ή Ctrl+Shift+O) γεμίζει το παράθυρο με εικόνα που κινείται με τη μουσική, για προβολέα ή stream. Στο «Σύστημα», δύο κλειστοί διακόπτες: «Now playing για streams» για το OBS και «Έξοδος OSC» για λογισμικό visuals ή φωτισμού.",
    ambient: false,
    show: { kind: "settings", target: "now-playing" },
  },
];

/**
 * «Τι νέο στην 1.1» (the owner, 2026-12-17: "follow same format, as v.1.0 guide, offering only after v1.0 is done"): the 10
 * tips of 1.1, in the same groups and rules as 1.0's; tests/tourTips11.test.ts checks them as tests/tourTips.test.ts does.
 */
export const TOUR_TIPS_1_1: readonly TourTip[] = [
  // ── «Μετά την ενημέρωση» ─────────────────────────────────────────────
  {
    id: "rerun-analysis", group: "start",
    title: "Μία ανάλυση για την 1.1",
    body: "Το «Ανάλυση · μόνο νέα» διαβάζει ξανά κάθε κομμάτι μία φορά, για το KeyNet και για τη δομή, και σε μεγάλη συλλογή θέλει ώρα. Κάποια keys θα αλλάξουν, αλλά όσα διάλεξες με το χέρι μένουν όπως είναι.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-tour="analysis-waiting"]', file: "components/layout/TopBar.tsx", text: 'data-tour="analysis-waiting"' },
    show: { kind: "settings", target: "bpm-key" },
  },
  {
    id: "palettes", group: "start",
    title: "Τα δικά σου χρώματα",
    body: "Στη «Χρωματική παλέτα» διάλεξε «Χαλκός», «Δάσος» ή «Κοβάλτιο», ή φτιάξε δύο δικά σου χρώματα στην «Προσωπική». Στο Mac, η «Διαφάνεια» ορίζει πόσο φαίνεται η επιφάνεια εργασίας πίσω από το παράθυρο.",
    ambient: false,
    show: { kind: "settings", target: "appearance", rows: ["Χρωματική παλέτα"] },
  },
  {
    id: "update-chip", group: "start", desktop: true,
    title: "Ενημέρωση από την πάνω μπάρα",
    body: "Όταν βγει νέα έκδοση, η πάνω μπάρα το γράφει, και με ένα κλικ τη λαμβάνεις και την εγκαθιστάς. Ο αυτόματος έλεγχος και η «Αυτόματη λήψη ενημερώσεων» έχουν πλέον ξεχωριστό διακόπτη.",
    ambient: false,
    show: { kind: "settings", target: "updates" },
  },

  // ── «Αρχεία» ─────────────────────────────────────────────────────────
  {
    id: "artists-multi", group: "library",
    title: "Πολλοί καλλιτέχνες μαζί",
    body: "Στους «Καλλιτέχνες» αριστερά, ⌘ κλικ (Ctrl στα Windows) προσθέτει έναν καλλιτέχνη δίπλα σε όσους φαίνονται ήδη. Η «Πλήρης σελίδα» ανοίγει πάνω από τη στήλη του set, χωρίς να φύγεις από τη λίστα.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[aria-label="Καλλιτέχνες"]', file: "components/library/LibraryArtists.tsx", text: 'aria-label="Καλλιτέχνες"' },
    show: { kind: "go", path: "/library", panel: "artists" },
  },

  // ── «Sets» ───────────────────────────────────────────────────────────
  {
    id: "set-picker", group: "sets",
    title: "Όλα τα sets μαζί",
    body: "Πάτησε το όνομα του set για να ψάξεις σε όλα σου τα sets, να φτιάξεις νέο ή να διαγράψεις πολλά μαζί. Τα «Crates» και η «Ανάλυση set» ανοίγουν σαν συρτάρια κάτω από αυτό.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-set-picker-trigger]", file: "components/library/SetPicker.tsx", text: "data-set-picker-trigger" },
    show: { kind: "go", path: "/library" },
  },
  {
    id: "pair-verdicts", group: "sets",
    title: "Τι ταιριάζει σε κάθε ζεύγος",
    body: "Ανάμεσα σε δύο κομμάτια, πράσινο με ✓ σημαίνει ότι το tempo ή το key ταιριάζει, πορτοκαλί με θαυμαστικό ρίσκο, κόκκινο ότι δεν ταιριάζει. Όσα δεν χωράνε σβήνουν στην άκρη, και τα βέλη δείχνουν τα υπόλοιπα.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-pair-pills]", file: "components/PairPills.tsx", text: "data-pair-pills" },
    show: { kind: "go", path: "/library" },
  },
  {
    id: "shaped-curves", group: "sets",
    title: "Μεταβάσεις με το χέρι",
    body: "Πάτησε μια μετάβαση και, στην «Επεξεργασία μετάβασης», πάτησε πάνω στη γραμμή της έντασης, του μπάσου ή του φίλτρου για να βάλεις σημείο. Με δεξί κλικ, το «Εισαγωγή σχήματος» βάζει έτοιμο σχήμα ενός bar, και το ⌘Z ή Ctrl+Z αναιρεί.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-transition-pill]", file: "components/transitions/TransitionPill.tsx", text: "data-transition-pill" },
    show: { kind: "go", path: "/library" },
  },

  // ── «Decks» ──────────────────────────────────────────────────────────
  {
    id: "whole-tracks", group: "decks",
    title: "Ολόκληρα κομμάτια στα decks",
    body: "Το «Ολόκληρα tracks στην κορυφή» στην πάνω μπάρα δείχνει κάθε κομμάτι από την αρχή ως το τέλος, με τα μέρη του, και ένα κλικ σε φράση πάει το deck εκεί. Το «Decks στην κορυφή» ανεβάζει τα decks πάνω από τη λίστα.",
    ambient: true, area: "decks",
    anchor: { selector: '[aria-label="Προβολή decks"]', file: "components/layout/DeckViewToggles.tsx", text: 'aria-label="Προβολή decks"' },
    when: f => f.loaded.A && f.loaded.B,
    show: { kind: "stay" },
  },
  {
    id: "mix-strip", group: "decks",
    title: "Η επόμενη μετάβαση μπροστά σου",
    body: "Όσο παίζει μια μίξη set ή το Automix, μια λωρίδα στα decks δείχνει πού φεύγει το ένα κομμάτι και πού μπαίνει το άλλο. Σύρε την αγκύλη σε άλλο μέρος ή πάτησε «Μίξη τώρα».",
    ambient: false,
  },
  {
    id: "learned-drops", group: "decks",
    title: "Drops που μαθαίνουν από εσένα",
    body: "Άνοιξέ τα στις Ρυθμίσεις και απάντησε στο «Είναι drop;» με δεξί κλικ σε ένα deck: η απάντηση αλλάζει αμέσως το όνομα του μέρους. Κάθε 25 απαντήσεις προτείνεται νέος κανόνας, που μπαίνει μόνο αν πατήσεις «Χρήση».",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => f.loaded.A && f.loaded.B && !f.prefs.learnedDrops,
    ...toSettings("deck-cues", "Drops που μαθαίνουν από εσένα"),
  },
];

/** «Τι νέο στην 1.2» (the owner, 2026-12-20: a short guide, one tip per highlight of the release). */
export const TOUR_TIPS_1_2: readonly TourTip[] = [
  // ── «Μετά την ενημέρωση» ─────────────────────────────────────────────
  {
    id: "auto-gain-target", group: "start",
    title: "Auto Gain με στόχο",
    body: "Το Auto Gain έχει πλέον προεπιλογή τα −12 LUFS, οπότε τα κομμάτια παίζουν έως 6 dB πιο δυνατά από πριν. Ο «Στόχος Auto Gain» πάει από −18 έως −9 LUFS, και στα −18 έχεις την ένταση της 1.1.",
    ambient: false,
    show: { kind: "settings", target: "playback" },
  },
  {
    id: "history-arrows", group: "start",
    title: "Πίσω και μπροστά",
    body: "Τα δύο βέλη στην αρχή της πάνω μπάρας σε πάνε στην προηγούμενη και στην επόμενη οθόνη, και με ⌘[ και ⌘] (Alt+← και Alt+→ στα Windows). Οι «Ρυθμίσεις», τα «Πρώτα βήματα» και το «Λεξικό όρων» είναι πλέον στο μενού με το ερωτηματικό.",
    ambient: false,
  },

  // ── «Αρχεία» ─────────────────────────────────────────────────────────
  {
    id: "excerpts", group: "library", profile: "dj",
    title: "Ένα κομμάτι σε τρία αποσπάσματα",
    body: "Στα «Αποσπάσματα», στο κάτω μέρος της κάρτας του κομματιού, ακούς το «Κύριο μέρος», την «Αλλαγή» ή την «Επιστροφή μπάσου» χωρίς να φορτώσεις deck. Τίποτα δεν γράφεται στην εγγραφή και τίποτα δεν μπαίνει στο «Ιστορικό».",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-track-excerpts]", file: "components/TrackExcerpts.tsx", text: "data-track-excerpts" },
    show: { kind: "go", path: "/library" },
  },

  // ── «Sets» ───────────────────────────────────────────────────────────
  {
    id: "mix-from-row", group: "sets",
    title: "Μίξη set από όποιο κομμάτι",
    body: "Κάνε δεξί κλικ σε ένα κομμάτι του set και διάλεξε «Μίξη set από εδώ»: εκείνο ξεκινά στο Deck A και η μίξη συνεχίζει ως το τέλος του set. Όσο παίζει, η «Επεξεργασία μετάβασης» δείχνει ως πότε μια αποθήκευση προλαβαίνει τη μίξη.",
    ambient: false,
    show: { kind: "go", path: "/library" },
  },

  // ── «Decks» ──────────────────────────────────────────────────────────
  {
    id: "timed-cue", group: "decks", profile: "dj",
    title: "Επόμενο κομμάτι στο cue του",
    body: "Με ανοιχτές τις «Προτάσεις επόμενου track στα decks», το κουμπί «Cue» δίπλα σε μια πρόταση τη φορτώνει σε παύση στο σωστό σημείο. Πάτησε Play όταν το πει η αντίστροφη μέτρηση, με το Sync ανοιχτό.",
    ambient: true, area: "decks",
    anchor: FACTS_ROW,
    when: f => f.loaded.A && f.loaded.B && !f.prefs.deckNextUp,
    ...toSettings("deck-cues", "Προτάσεις επόμενου track στα decks"),
  },

  // ── «Μετά το set / stream» ───────────────────────────────────────────
  {
    id: "youtube-covers", group: "after",
    title: "Εξώφυλλο για το βίντεο",
    body: "Το «Πακέτο για YouTube» ανοίγει για κάθε εγγραφή, και από το ⌘K (Ctrl+K στα Windows). Διάλεξε «Στυλ εξωφύλλου» και πρόσθεσε εικόνες ή loops στην ενότητα «Τα αρχεία μου».",
    ambient: false,
    show: { kind: "go", path: "/history" },
  },
];

/** «Τι νέο στις 1.3 και 1.4» (the owner, 2026-12-28: one guide for both, since 1.3 alone had too little): seven steps
 *  for 1.4 and three for 1.3 (the file import, «Πού το έχω», the mix debrief), in the window's group order. */
export const TOUR_TIPS_1_4: readonly TourTip[] = [
  // ── «Μετά την ενημέρωση» ─────────────────────────────────────────────
  {
    id: "analysis-in-parts", group: "start",
    title: "Η ανάλυση σε μέρη",
    body: "Τρέξε μία φορά την «Ανάλυση · μόνο νέα»: ανοίγει παράθυρο με ό,τι περιμένει σε έξι μέρη, και διαλέγεις τι θα γίνει τώρα. Το αποτέλεσμα έρχεται σε παράθυρο και ανοίγει ξανά από τις Ρυθμίσεις, στην «Τελευταία εργασία».",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[data-tour="analysis-waiting"]', file: "components/layout/TopBar.tsx", text: 'data-tour="analysis-waiting"' },
    show: { kind: "settings", target: "bpm-key" },
  },
  {
    id: "auto-bass-swap", group: "start",
    title: "Το «Αυτόματο» μιξάρει αλλιώς",
    body: "Το «Αυτόματο» διαλέγει πλέον «Αλλαγή μπάσου» και κρατά περισσότερο, ως 48 bars όταν το κομμάτι που φεύγει είναι στα 125 με 142 BPM. Μια μετάβαση που τον τύπο της τον διάλεξες εσύ παίζει όπως πριν.",
    ambient: false,
  },
  {
    id: "settings-seven", group: "start",
    title: "Ρυθμίσεις σε επτά ενότητες",
    body: "Η «Ανάλυση αρχείων ήχου» είναι πλέον μέσα στη «Συλλογή», δίπλα στη «Σάρωση», και οι εισαγωγές από djay Pro και Traktor είναι κάρτες που ανοίγουν με ένα κλικ. Οι «Ενημερώσεις» και η «Τελευταία εργασία» πήγαν στα «Γενικά».",
    ambient: false,
    show: { kind: "settings", target: "library" },
  },

  // ── «Αρχεία» ─────────────────────────────────────────────────────────
  {
    id: "lists-beside-set", group: "library",
    title: "Οι λίστες δίπλα στο set",
    body: "Η καρτέλα «Λίστες» του αριστερού panel έχει τα Likes και τις λίστες που έχεις εισαγάγει, ανά χρονιά. Ένα κλικ δείχνει τα κομμάτια στη θέση του πίνακα, και όσα έχουν αρχείο σύρονται στο set.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: '[aria-label="Καρτέλες πλαϊνής στήλης"]', file: "components/library/LibrarySidePanel.tsx", text: 'ariaLabel="Καρτέλες πλαϊνής στήλης"' },
    show: { kind: "go", path: "/library", panel: "lists" },
  },
  {
    id: "file-import", group: "library",
    title: "Likes και λίστες από αρχείο",
    body: "Στις «Πηγές», η «Εισαγωγή αρχείου…» φέρνει τα Likes και τις λίστες σου από το Spotify ή το SoundCloud, από ένα αρχείο που κατέβασες εσύ. Μετά βλέπεις ποια από αυτά τα κομμάτια έχεις ήδη ως αρχεία και ποια λείπουν.",
    ambient: false,
    show: { kind: "go", path: "/collections" },
  },
  {
    id: "where-places", group: "library",
    title: "Πού έχεις κάθε κομμάτι",
    body: "Η σελίδα «Πού το έχω» έχει κάθε κομμάτι μία φορά, με ένα σημάδι για κάθε μέρος όπου το έχεις: ως αρχείο, στο Spotify ή στο SoundCloud. Το ✓ λέει ότι είναι εκεί, και το ερωτηματικό ότι μάλλον ταιριάζει και περιμένει το ναι σου.",
    ambient: false,
    show: { kind: "go", path: "/where" },
  },
  {
    id: "live-lists", group: "library", desktop: true,
    title: "Οι λίστες σου ζωντανά",
    body: "Στις «Ζωντανές λίστες» συνδέεις το YouTube ή το Spotify με δική σου εφαρμογή developer, μόνο για ανάγνωση. Βλέπεις ποια κομμάτια κάθε λίστας έχεις ήδη ως αρχεία, και τίποτα από τη συλλογή σου δεν στέλνεται.",
    ambient: false,
    show: { kind: "go", path: "/live" },
  },

  // ── «Sets» ───────────────────────────────────────────────────────────
  {
    id: "psy-types", group: "sets",
    title: "Επτά νέοι τύποι μετάβασης",
    body: "Στην «Επεξεργασία μετάβασης» υπάρχουν επτά τύποι για psytrance και progressive, όπως η «Αλλαγή μπάσου» και το «Ταξίδι», που βρίσκουν μόνοι τους τη θέση τους στα δύο κομμάτια. Η κάρτα δίπλα τους λέει αν ο καθένας ταιριάζει στο ζευγάρι, και γιατί.",
    ambient: true, where: { path: "/library" },
    anchor: { selector: "[data-transition-pill]", file: "components/transitions/TransitionPill.tsx", text: "data-transition-pill" },
    show: { kind: "go", path: "/library" },
  },
  {
    id: "better-copy", group: "sets",
    title: "Αρχεία που θέλουν καλύτερο αντίγραφο",
    body: "Στο set, ένα μικρό εικονίδιο αρχείου σημειώνει κάθε κομμάτι που είναι πιθανό transcode, χαλασμένο, με ψαλίδισμα ή χαμηλής ποιότητας, με την αιτία όταν περνάς τον δείκτη. Η γραμμή στατιστικών του set δίνει το σύνολο.",
    ambient: false,
    show: { kind: "go", path: "/library" },
  },

  // ── «Μετά το set / stream» ───────────────────────────────────────────
  {
    id: "mix-debrief", group: "after",
    title: "Απολογισμός της μίξης σου",
    body: "Άνοιξε την «Καταγραφή μίξης» στις Ρυθμίσεις πριν παίξεις. Μετά, ο «Απολογισμός μίξης» στο «Ιστορικό» δείχνει κάθε μετάβαση με τους αριθμούς της, και ο «Γραπτός απολογισμός» σχολιάζει τη μίξη με το μοντέλο AI που έχεις ορίσει.",
    ambient: false,
    show: { kind: "settings", target: "recording", rows: ["Καταγραφή μίξης"] },
  },
];

/** Each tour's tips, by its id (lib/tour.ts TOUR_ORDER). */
export const TOUR_LISTS: Readonly<Record<string, readonly TourTip[]>> = { "1.0": TOUR_TIPS, "1.1": TOUR_TIPS_1_1, "1.2": TOUR_TIPS_1_2, "1.4": TOUR_TIPS_1_4 };

/** A tour's tips; an unknown tour is the newest. */
export const tipsOf = (tour: string | null | undefined): readonly TourTip[] => TOUR_LISTS[tour ?? TOUR_ID] ?? TOUR_LISTS[TOUR_ID];

/** The tour a tip belongs to, or null. */
export function tourOfTip(id: string): string | null {
  return Object.keys(TOUR_LISTS).find(tour => TOUR_LISTS[tour].some(tip => tip.id === id)) ?? null;
}

/** A tip of any tour, by its id. */
export const anyTip = (id: string | undefined): TourTip | undefined =>
  id === undefined ? undefined : Object.values(TOUR_LISTS).flatMap(tips => tips).find(tip => tip.id === id);
