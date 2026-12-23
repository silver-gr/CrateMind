// Greek UI copy for transitions (plan Appendix B). Never show a preset, curve or reason key: go through here.
import type { TransitionFlags } from "./flags";
import { MAX_TEMPO_DEVIATION, STRETCH_WARN } from "./planner";
import type { EqCurve, FilterCurve, LoopBeats, NamedPreset, Preset, ReasonCode, TransitionParams, VolumeCurve } from "./types";

export const PRESET_LABELS: Record<Preset, string> = {
  auto: "Αυτόματο", custom: "Προσαρμογή", fade: "Ξεθώριασμα", rise: "Άνοδος", blend: "Ανάμειξη", wave: "Κύμα",
  melt: "Λιώσιμο", slam: "Κόψιμο", dissolve: "Διάλυση", surge: "Έκρηξη", afterglow: "Απόηχος",
  echo_out: "Έξοδος με echo (παλιά)", long_blend: "Μακριά ανάμειξη", lull_drop: "Ηρεμία και drop (παλιά)", band_by_band: "Μία ζώνη τη φορά",
  bass_swap: "Αλλαγή μπάσου", journey: "Ταξίδι", borrowed_drop: "Ξένο drop", top_first: "Πρίμα πρώτα",
  cut_on_one: "Κοφτό στο «1»", echo_tail: "Έξοδος με echo", short_lull: "Ηρεμία και drop",
  none: "Χωρίς μετάβαση",
};

export const PRESET_BLURBS: Record<Exclude<Preset, "custom">, string> = {
  auto: "Διαλέγεται από κλειδιά, BPM και προφίλ των δύο tracks",
  fade: "Ομαλό crossfade, χωρίς EQ και φίλτρο",
  afterglow: "Ομαλό crossfade, τα μπάσα αλλάζουν στη μέση",
  blend: "Επικάλυψη, οι τρεις ζώνες του EQ αλλάζουν μαζί",
  band_by_band: "Πρίμα, μετά μεσαία, τα μπάσα στο τέλος",
  long_blend: "Μπάσα στη μέση, μεσαία και πρίμα στο τέλος",
  rise: "LP ανοίγει το επόμενο, HP κλείνει αυτό που φεύγει",
  wave: "LP και στα δύο, τα μπάσα αλλάζουν στη μέση",
  melt: "HP και fade και στα δύο, μπάσα στη μέση",
  dissolve: "Μισό HP σε αυτό που φεύγει, μπάσα και cut στο τέλος",
  surge: "HP ανοίγει το επόμενο, 4 beat loop, μπάσα από την αρχή",
  lull_drop: "HP σε αυτό που φεύγει, μικρή ηρεμία, μετά το επόμενο γεμάτο",
  slam: "Cut στη μέση του παραθύρου, τα μπάσα φεύγουν μετά το πρώτο beat",
  echo_out: "Ηχώ σε αυτό που φεύγει, cut στη μέση",
  bass_swap: "Το επόμενο μπαίνει χωρίς μπάσο, τα μπάσα αλλάζουν μέσα σε 1 beat",
  journey: "Το outro σβήνει μόνο του και το intro ακούγεται από την αρχή του",
  borrowed_drop: "Χτίζει αυτό που φεύγει, πέφτει το drop του επόμενου",
  top_first: "Πρώτα τα πρίμα, μετά τα μεσαία, τελευταίο το μπάσο",
  cut_on_one: "Μικρή παύση και cut ακριβώς στο «1»",
  echo_tail: "Η ηχώ αυτού που φεύγει σκεπάζει την αλλαγή",
  short_lull: "Τέσσερα bars αδυνάτισμα, μετά όλο το βάρος του επόμενου",
  none: "Cut στο τέλος, χωρίς επικάλυψη",
};

export const PRESET_GROUP_LABELS = {
  general: "Γενικά",
  flow: "Ροή",
  drops: "Πάνω σε drop",
  rescue: "Δύσκολο ζευγάρι",
  simple: "Απλές",
} as const;

export const VOLUME_LABELS: Record<VolumeCurve, string> = {
  smooth: "Ομαλό crossfade", overlap: "Επικάλυψη", fade_fade: "Fade in / fade out", cut_fade: "Cut in / fade out",
  fade_cut: "Fade in / cut out", center_cut: "Κεντρικό cut", linear: "Γραμμικό crossfade", fade_fast: "Fade in / γρήγορο out",
  echo_out: "Echo και cut στη μέση", lull_drop: "Ηρεμία και είσοδος στο τέλος",
  carry: "Κάτω από το groove, μετά αλλαγή", ring: "Το outro σβήνει μόνο του", enter_end: "Μικρή παύση και είσοδος στο τέλος", enter_build: "Είσοδος στο τέλος", echo_line: "Echo και cut στη γραμμή",
};

export const EQ_LABELS: Record<EqCurve, string> = {
  bass_swap_center: "Εναλλαγή μπάσων στο κέντρο", bass_swap_end: "Εναλλαγή μπάσων στο τέλος",
  bass_swap_start: "Εναλλαγή μπάσων στην αρχή", three_band: "Fade 3 ζωνών", bass_cut_quick: "Γρήγορο κόψιμο μπάσων",
  bass_cut_long: "Αργό κόψιμο μπάσων", fade_out_start: "Fade out από την αρχή", bass_fade_out: "Fade out μπάσων",
  bass_swap_staged: "Σταδιακά: μπάσα στη μέση, μεσαία και πρίμα στο τέλος",
  band_by_band: "Μία ζώνη τη φορά: πρίμα, μεσαία, μπάσα στο τέλος", bass_swap_beat: "Εναλλαγή μπάσων σε 1 beat", bass_swap_ring: "Εναλλαγή σε 1 beat, πριν από την ουρά",
  top_first: "Πρίμα, μεσαία, μπάσα στο τελευταίο beat", bass_out_last: "Χωρίς μπάσο στα 2 τελευταία beats", none: "Καμία",
};

export const FILTER_LABELS: Record<FilterCurve, string> = {
  lpf_out: "LP έξοδος", lpf_in: "LP είσοδος", lpf_in_lpf_out: "LP είσοδος / LP έξοδος", lpf_in_hpf_out: "LP είσοδος / HP έξοδος",
  hpf_out: "HP έξοδος", hpf_in: "HP είσοδος", hpf_in_hpf_out: "HP είσοδος / HP έξοδος", hpf_in_lpf_out: "HP είσοδος / LP έξοδος",
  hpf_half_out: "HP μισή έξοδος", lpf_tail: "LP στην ουρά", none: "Κανένα",
};

export const REASON_LABELS: Record<ReasonCode, string> = {
  same_key: "ίδιο κλειδί", adjacent_key: "γειτονικό κλειδί", relative_key: "σχετικό κλειδί", key_clash: "ασύμβατα κλειδιά",
  key_unknown: "άγνωστο κλειδί", texture_pair: "και τα δύο «υφή»", bpm_close: "κοντινό BPM", bpm_far: "μακρινό BPM", bpm_out_of_range: "BPM εκτός εύρους pitch",
  bpm_unknown: "άγνωστο BPM", profile_cut: "το προφίλ επιτρέπει cut",
  no_grid: "χωρίς beatgrid", no_room: "δεν χωρά παράθυρο", exit_cue: "από το exit cue", entry_cue: "στο entry cue",
  grid_estimated: "εκτιμώμενο grid", structure_out: "έξοδος από τη δομή", structure_in: "είσοδος από τη δομή",
  structure_intro: "με εισαγωγή πριν το μπάσο", intro_skipped: "χωρίς εισαγωγή",
  no_drop: "χωρίς drop στο δεύτερο μισό", no_intro: "το επόμενο δεν έχει εισαγωγή",
};

/** Status strip, pill and editor strings. */
export const MIX_COPY = {
  mix: "Μίξη", now: "τώρα", next: "επόμενο", transitionTo: "μετάβαση σε", skip: "Παράλειψη", stop: "Διακοπή",
  started: "Η μίξη ξεκίνησε", stopped: "Η μίξη σταμάτησε", lateCut: "Το επόμενο κομμάτι δεν φορτώθηκε εγκαίρως — απλό cut",
  cut: "απλό cut", stopHint: "Διακοπή μίξης (η αναπαραγωγή συνεχίζει)", stopHintWindow: "Διακοπή μίξης (συνεχίζει μόνο το επόμενο κομμάτι)",
  notLoaded: "Η μίξη σταμάτησε: το επόμενο κομμάτι δεν φορτώθηκε", pressAgain: "Πάτα ξανά για αντικατάσταση",
  unmixable: "χωρίς μίξη", previewTransition: "Προεπισκόπηση μετάβασης", savedTransition: "Αποθηκευμένη μετάβαση",
  editorTitle: "Επεξεργασία μετάβασης", save: "Αποθήκευση", close: "Κλείσιμο", preview: "Προεπισκόπηση",
  resetAuto: "Επαναφορά σε Αυτόματο", unsaved: "Μη αποθηκευμένες αλλαγές", discard: "Απόρριψη", tempoMatch: "Ταίριασμα tempo",
  volume: "Ένταση", eq: "EQ", filter: "Φίλτρο", loop: "Loop", saved: "Η μετάβαση αποθηκεύτηκε",
  playAsMix: "Αναπαραγωγή ως μίξη", stopMix: "Διακοπή μίξης",
  unsavedText: "Η μετάβαση έχει αλλαγές που δεν αποθηκεύτηκαν.", keepEditing: "Συνέχεια επεξεργασίας",
} as const;

export const LOOP_LABELS: Record<LoopBeats | "none", string> = {
  1: "1 beat loop", 2: "2 beat loop", 4: "4 beat loop", 8: "8 beat loop", 16: "16 beat loop", none: "Χωρίς loop",
};

export const loopLabel = (beats: LoopBeats | null) => LOOP_LABELS[beats ?? "none"];

/** Editor controls (overview, presets row, length and nudge buttons). The nudge buttons' accessible names are full Greek sentences. */
export const CONTROL_COPY = {
  presets: "Τύπος μετάβασης", overview: "Επισκόπηση των δύο tracks", viewport: "Περιοχή προβολής",
  length: "Διάρκεια", window: "Παράθυρο", incoming: "Είσοδος", bars: "Διάρκεια σε bars",
  barsLess: "−1 bar · Μείωση διάρκειας", barsMore: "+1 bar · Αύξηση διάρκειας",
  barsHint: "Σύρε ή γράψε bars · βέλη ±1 · Shift ±4",
  windowBarBack: "Μετακίνηση παραθύρου 1 bar πίσω", windowBeatBack: "Μετακίνηση παραθύρου 1 beat πίσω",
  windowBeatFwd: "Μετακίνηση παραθύρου 1 beat μπροστά", windowBarFwd: "Μετακίνηση παραθύρου 1 bar μπροστά",
  inBeatBack: "Μετακίνηση εισόδου 1 beat αριστερά", inBeatFwd: "Μετακίνηση εισόδου 1 beat δεξιά",
  inBarBack: "Μετακίνηση εισόδου 1 bar αριστερά", inBarFwd: "Μετακίνηση εισόδου 1 bar δεξιά",
  autoLocked: "Η μετάβαση είναι αποθηκευμένη: για Αυτόματο πάτα «Επαναφορά σε Αυτόματο»",
  rate: "Ρυθμός εισόδου",
  settings: "Ρυθμίσεις", settingsHint: "Μια αλλαγή εδώ γίνεται «Προσαρμογή»",
  zoom: "Ζουμ προβολής", zoomIn: "Μεγέθυνση", zoomOut: "Σμίκρυνση", zoomReset: "Επαναφορά προβολής", zoomWheel: "Shift + ροδέλα",
  zoomAll: "Όλο το ζεύγος",
  echoNoFx: "Τα εφέ δεν είναι διαθέσιμα: αυτή η μετάβαση θα παίξει ως απλό cut στη μέση του παραθύρου, χωρίς ηχώ",
} as const;

/** Editor dialog strings beyond MIX_COPY (toasts, lane labels, the no-grid notice, preview states). */
export const EDITOR_COPY = {
  saving: "Αποθήκευση…", saveFailed: "Δεν ήταν δυνατή η αποθήκευση της μετάβασης",
  undo: "Αναίρεση", redo: "Επανάληψη",
  resetDone: "Η μετάβαση επανήλθε σε Αυτόματο", resetFailed: "Δεν ήταν δυνατή η επαναφορά σε Αυτόματο",
  outgoing: "Έξοδος", incoming: "Είσοδος", stopPreview: "Διακοπή προεπισκόπησης",
  previewHint: "Διάστημα", noGrid: "Ένα από τα δύο κομμάτια δεν έχει beatgrid: η μετάβαση θα γίνει cut.",
  loading: "Φόρτωση beatgrid…", cutNotice: "Χωρίς μετάβαση: το επόμενο κομμάτι μπαίνει με cut στο τέλος.",
  unmixable: "Το ένα κομμάτι δεν παίζει στη μηχανή μίξης: η μετάβαση θα γίνει cut και η προεπισκόπηση δεν είναι διαθέσιμη.",
  unmixableChip: "Χωρίς μίξη",
  gridChip: "Αβέβαιο beatgrid",
  gridTipOut: "Το beatgrid του κομματιού που φεύγει είναι εκτίμηση ή δεν είναι σίγουρο πού αρχίζει το bar: οι αριθμοί των bars μπορεί να απέχουν ένα beat. Όρισε το downbeat στο deck για να το διορθώσεις.",
  gridTipIn: "Το beatgrid του κομματιού που μπαίνει είναι εκτίμηση ή δεν είναι σίγουρο πού αρχίζει το bar: οι αριθμοί των bars μπορεί να απέχουν ένα beat. Όρισε το downbeat στο deck για να το διορθώσεις.",
  gridTipBoth: "Το beatgrid και των δύο κομματιών είναι εκτίμηση ή δεν είναι σίγουρο πού αρχίζει το bar: οι αριθμοί των bars μπορεί να απέχουν ένα beat. Όρισε το downbeat στο deck για να το διορθώσεις.",
  customBlurb: "Ρυθμίσεις ή καμπύλες αλλαγμένες με το χέρι",
} as const;

/** The editor during a live mix of this set (lib/mix/liveLock.ts): until when a save is heard in this play. */
export const LOCK_COPY = {
  open: (time: string) => `Κλειδώνει σε ${time}`,
  openTip: "Αποθήκευσε ως τότε για να ακουστεί η αλλαγή σε αυτή τη μίξη. Μετά η μετάβαση παίζει όπως είναι αποθηκευμένη.",
  passed: "Το νέο παράθυρο πέρασε",
  passedTip: "Το παράθυρο που όρισες αρχίζει πριν από το σημείο που παίζει τώρα, ή πολύ κοντά του. Μετακίνησέ το πιο μετά για να ακουστεί σε αυτή τη μίξη.",
  locked: "Κλείδωσε",
  lockedTip: "Η μετάβαση παίζει όπως ήταν αποθηκευμένη. Μια αποθήκευση τώρα ισχύει από την επόμενη φορά.",
  savedLate: "Αποθηκεύτηκε, αλλά η μετάβαση είχε ήδη κλειδώσει: η αλλαγή θα ακουστεί την επόμενη φορά.",
} as const;

/** Curves shaped by hand on the lanes: the lanes' description while a line is lit, and why a window takes no points. */
export const CURVE_EDIT_COPY = {
  hint: "Πάτα πάνω στη φωτεινή γραμμή για νέο σημείο σε bar ή μισό bar· σύρε ένα σημείο πάνω-κάτω για την τιμή του και δεξιά-αριστερά ανά μισό bar· διπλό κλικ το σβήνει.",
  notPlayable: "Το παράθυρο δεν χωράει με αυτή τη διάρκεια: άλλαξε τη διάρκεια για να σχεδιάσεις.",
  // The right-click menu on a line: a point's removal, then the shapes it can insert over one bar.
  removePoint: "Αφαίρεση σημείου",
  insertShape: "Εισαγωγή σχήματος",
  triangle: "Τρίγωνο",
  rampUp: "Ράμπα προς τα πάνω",
  rampDown: "Ράμπα προς τα κάτω",
  square: "Τετράγωνο",
} as const;

/** «Χρονισμός από τη δομή»: the switch, its per-pair hint and the two lane markers. */
export const STRUCTURE_COPY = {
  toggle: "Χρονισμός από τη δομή", scope: "για όλες τις μεταβάσεις", scopeTip: "Ισχύει για όλες τις μεταβάσεις",
  outPhrase: "Έξοδος: σε γραμμή φράσης", outSame: "Έξοδος: όπως πριν",
  inBass: "Είσοδος: το πρώτο μπάσο στην εναλλαγή", inSame: "Είσοδος: όπως πριν",
  inIntro: (n: number) => `Είσοδος: το πρώτο μπάσο στην εναλλαγή αλλά με ${n} μπάρες εισαγωγή πριν το μπάσο`,
  introSkipped: "χωρίς εισαγωγή",
  anchored: "Η μετάβαση έχει δικό της παράθυρο", firstBass: "Πρώτο μπάσο", firstDrop: "Πρώτο drop", bassEnd: "Τέλος μπάσου",
} as const;

/** What the structure decided for a pair, from the planner's reasons; `anchored`: the draft holds both anchors. */
export const structureHint = (reasons: readonly string[], anchored: boolean, intro?: number): string => {
  if (anchored) return STRUCTURE_COPY.anchored;
  const incoming = reasons.includes("structure_in") && reasons.includes("structure_intro") && intro != null ? STRUCTURE_COPY.inIntro(intro)
    : reasons.includes("structure_in") ? STRUCTURE_COPY.inBass : STRUCTURE_COPY.inSame;
  return `${reasons.includes("structure_out") ? STRUCTURE_COPY.outPhrase : STRUCTURE_COPY.outSame} · ${incoming}${reasons.includes("intro_skipped") ? ` · ${STRUCTURE_COPY.introSkipped}` : ""}`;
};

/** The guidance beside the types (`presetGuide.ts`): what each says for the pair on screen, in plain words for a DJ who is learning. */
const nBars = (n: number) => (n === 1 ? "1 bar" : `${n} bars`);
const inBars = (n: number) => (n === 1 ? "στο 1 bar" : `στα ${n} bars`);
/** The next track's bars before its bass, from its entry cue when it has one; `outBars`: as many as they last on the outgoing track. */
interface Intro { bars: number; outBars: number; end: "bass" | "drop"; cue: boolean }
const has = (i: Intro, only = "") => `${i.cue ? "Από το entry cue το επόμενο" : "Το επόμενο"} έχει ${only}${nBars(i.bars)} ${i.end === "drop" ? "ως το drop του" : "χωρίς μπάσο"}${i.outBars === i.bars ? "" : ` (όσο ${i.outBars} του άλλου)`}`;
const hasOnly = (i: Intro) => has(i, "μόνο ");
const SIDE = { out: "αυτού που φεύγει", in: "του επόμενου", both: "των δύο" } as const;
export const GUIDE_COPY = {
  open: "Οδηγίες", card: "Οδηγίες για αυτό το ζευγάρι", oldType: "παλιός τύπος",
  where: "Πού", listen: "Άκου", notWhen: "Όχι όταν", suggestion: "Πρόταση",
  noPair: "Η αλλαγή θα γίνει cut, οπότε δεν υπάρχει κάτι να κριθεί για αυτό το ζευγάρι.",
  loading: "Διαβάζεται η δομή των δύο κομματιών…",
  /** The line under a type's name in the picker, and the card's title. */
  verdict: { good: "Ταιριάζει", ok: "Γίνεται", avoid: "Όχι εδώ", unknown: "Άγνωστο", suggested: "Προτείνεται" },
  title: { good: "Ταιριάζει εδώ", ok: "Γίνεται, χωρίς να ξεχωρίζει", avoid: "Όχι σε αυτό το ζευγάρι", unknown: "Δεν μπορεί να κριθεί ακόμα", suggested: "Προτείνεται εδώ" },
  autoLine: "Διαλέγει για σένα", noneLine: "Απλό cut",
  unknown: {
    missing: (side: keyof typeof SIDE) => `Δεν έχει μετρηθεί η δομή ${SIDE[side]}: τρέξε «Ανάλυση · μόνο νέα» για να κριθεί.`,
    unsure: (side: keyof typeof SIDE) => `Η δομή ${SIDE[side]} δεν είναι σίγουρη: βρες με το αυτί πού αλλάζει το μπάσο.`,
    lines: (side: keyof typeof SIDE) => `Το beatgrid ${SIDE[side]} δεν έχει γραμμές φράσης: βρες με το αυτί πού αλλάζει το μπάσο.`,
    noBass: "Δεν βρέθηκε μπάσο στο πρώτο μισό του επόμενου: άκου πού μπαίνει πριν διαλέξεις.",
    window: "Το παράθυρο δεν χωράει εδώ, οπότε δεν μπορεί να κριθεί.",
    cue: "Το entry ή το exit cue βγάζει τον τύπο από τη θέση του: άκου την αλλαγή πριν την κρατήσεις.",
  },
  why: {
    bassFirst: "Το επόμενο έχει μπάσο από το πρώτο bar: δεν έχει intro για να μπει κάτω από το groove.",
    cueBass: "Το entry cue του επόμενου είναι πάνω στο μπάσο: δεν μένει intro για να μπει από κάτω.",
    farTempo: (pct: number) => `Τα tempo απέχουν ${pct}% και δεν ταιριάζουν: θα ακούγονται δύο ρυθμοί μαζί.`,
    swapGood: (i: Intro) => `${has(i)}: χωράει κάτω από το groove ως την αλλαγή.`,
    swapOk: (i: Intro) => `${hasOnly(i)}: η αλλαγή θα έρθει γρήγορα.`,
    swapAvoid: (i: Intro) => `${hasOnly(i)}: δεν προλαβαίνει να μπει από κάτω.`,
    swapClash: (keys: string, bars: number) => `Τα κλειδιά συγκρούονται (${keys}): γι' αυτό μπαίνει με ${nBars(bars)}, να μην μπλέξουν πολύ οι μελωδίες.`,
    swapClashLong: (keys: string, bars: number, short: number) => `Τα κλειδιά συγκρούονται (${keys}): με ${bars} bars οι μελωδίες μπλέκουν πιο πολύ απ' ό,τι με ${short}.`,
    // With a cue, or an octave apart, the opening is long enough without the outro's number.
    journeyGood: (i: Intro, tail: number) => `${has(i)}${i.cue || i.outBars !== i.bars ? "" : ` και αυτό που φεύγει ${nBars(tail)} κλείσιμο`}: ακούγονται και τα δύο.`,
    journeyOk: (i: Intro) => `${hasOnly(i)}: το ταξίδι θα είναι σύντομο.`,
    journeyShort: (i: Intro) => `${hasOnly(i)}: το ταξίδι θέλει τουλάχιστον 9.`,
    journeyClash: (keys: string) => `Τα κλειδιά συγκρούονται (${keys}) και οι μελωδίες ακούγονται μαζί: άκου το πριν το κρατήσεις.`,
    journeyBass: "Το επόμενο έχει μπάσο από το πρώτο bar: δεν έχει intro να ακουστεί.",
    journeyTail: (tail: number) => tail > 0 ? `Αυτό που φεύγει έχει μόνο ${nBars(tail)} κλείσιμο: δεν μένει κάτι να σβήσει.` : "Αυτό που φεύγει έχει μπάσο ως το τέλος του: δεν μένει κλείσιμο να σβήσει.",
    dropGood: (at: string) => `Αυτό που φεύγει έχει drop στο ${at}: στη θέση του πέφτει το επόμενο.`,
    dropAvoid: (half: string) => `Αυτό που φεύγει δεν έχει drop στο δεύτερο μισό του, μετά το ${half}.`,
    topGood: (i: Intro, keys: string) => `${has(i)} και τα κλειδιά ταιριάζουν (${keys}).`,
    // Fewer words with a cue or an octave apart: the longest sentence is the one the card was measured with (116 characters).
    topTexture: (i: Intro) => `${has(i)} και τα δύο είναι «υφή», χωρίς μελωδίες${i.cue || i.outBars !== i.bars ? "" : " να συγκρουστούν"}.`,
    topKey: "Δεν είναι σίγουρα τα κλειδιά: άκου αν ταιριάζουν οι μελωδίες πριν το κρατήσεις.",
    topShort: (i: Intro) => `${hasOnly(i)}: πρίμα και μεσαία αλλάζουν γρήγορα.`,
    topBass: "Το επόμενο έχει μπάσο από το πρώτο bar: μένει κλειστό 8 bars, ως την αλλαγή.",
    topClash: (keys: string) => `Τα κλειδιά συγκρούονται (${keys}) και εδώ οι μελωδίες ακούγονται μαζί.`,
    cutGood: (bpm: number) => `Στα ${bpm} BPM ένα beat παύσης κρατάει την ορμή.`,
    cutOk: (bpm: number) => `Στα ${bpm} BPM είναι στο όριο: από 145 και πάνω δένει καλύτερα.`,
    cutAvoid: (bpm: number) => `Στα ${bpm} BPM ακούγεται απότομο: ταιριάζει από 145 BPM και πάνω.`,
    echoTempo: (pct: number) => `Τα tempo απέχουν ${pct}%: η ηχώ σκεπάζει την αλλαγή και δεν χρειάζεται ταίριασμα.`,
    echoKey: (keys: string) => `Τα κλειδιά συγκρούονται (${keys}): με την ηχώ οι μελωδίες δεν παίζουν μαζί.`,
    echoOk: (pct: number, octave: boolean) => `Δεν το χρειάζεσαι εδώ: ${octave ? `το ένα tempo είναι ${pct > 0 ? "περίπου " : ""}διπλάσιο από το άλλο` : pct > 0 ? `τα tempo απέχουν μόνο ${pct}%` : "έχουν το ίδιο tempo"}, άρα τα beats ταιριάζουν.`,
    lullGood: (at: string) => `Το επόμενο ανοίγει με drop στο ${at}, μετά από build-up (το ανέβασμα πριν από το drop).`,
    lullOk: "Κρατάει μόνο 4 bars και κάνει για κάθε ζευγάρι, αλλά το επόμενο δεν ανοίγει με build-up (ανέβασμα) και drop.",
    fadeGood: (n: number) => `Κανένα από τα δύο δεν έχει μπάσο ${inBars(n)} της αλλαγής.`,
    fadeOk: (n: number) => `Μόνο το ένα έχει μπάσο ${inBars(n)} της αλλαγής: δεν θολώνει, αλλά ακούγεται η αλλαγή στο βάρος.`,
    fadeAvoid: (n: number) => `Έχουν μπάσο και τα δύο ${inBars(n)} της αλλαγής: θα ακουστούν μαζί και θα θολώσει.`,
    afterglow: "Απλή λύση 8 bars για κάθε ζευγάρι, όταν τίποτα άλλο δεν ταιριάζει καλύτερα.",
  },
  old: "Είναι παλιός τύπος: παίζει ακριβώς όπως τον αποθήκευσες, αλλά δεν προσφέρεται πια.",
  custom: "Άλλαξες ρυθμίσεις ή καμπύλες με το χέρι, οπότε οι οδηγίες των τύπων δεν ισχύουν πια ακριβώς.",
  none: "Το επόμενο μπαίνει μόλις τελειώσει αυτό που παίζει, χωρίς επικάλυψη.",
  auto: "Το «Αυτόματο» διαλέγει τύπο από τα tempo και τα κλειδιά των δύο.",
  place: {
    swap: (at: string, rel: string) => `Τα μπάσα αλλάζουν στο ${at}${rel}.`,
    journey: (at: string, gap: number) => gap > 0
      ? `Το μπάσο κλείνει στο ${at} και το νέο έρχεται ${nBars(gap)} μετά: το κενό είναι η ανάσα του.`
      : `Το μπάσο κλείνει στο ${at} και αμέσως μπαίνει το νέο.`,
    top: (at: string) => `Τα μπάσα αλλάζουν τελευταία, στο ${at}.`,
    drop: (at: string, onDrop: boolean) => `Το επόμενο πέφτει στο ${at}${onDrop ? ", στη θέση του drop αυτού που φεύγει" : ""}.`,
    cut: (at: string) => `Το cut γίνεται στο ${at}, πάνω στο «1» (το πρώτο beat του bar).`,
    lull: (at: string) => `Το επόμενο μπαίνει με όλο του το βάρος στο ${at}.`,
    echo: (at: string) => `Το cut γίνεται στο ${at} και η ηχώ σβήνει πάνω στο επόμενο.`,
    fade: (from: string, to: string) => `Τα δύο αλλάζουν σιγά σιγά, από το ${from} ως το ${to}.`,
    atStop: ", εκεί που σταματά το μπάσο αυτού που φεύγει",
    beforeStop: (n: number) => `, ${nBars(n)} πριν σταματήσει το μπάσο αυτού που φεύγει`,
    afterStop: (n: number) => `, ${nBars(n)} αφού σταμάτησε το μπάσο αυτού που φεύγει`,
  },
  listenFor: {
    bass_swap: "Ως την αλλαγή ακούς ένα μόνο μπάσο. Το νέο πρέπει να πέσει πάνω στο «1», χωρίς κενό.",
    journey: "Το outro (το κλείσιμο χωρίς μπάσο) σβήνει και από κάτω ακούγεται καθαρά το intro του επόμενου.",
    top_first: "Πρώτα αλλάζουν τα πιατίνια, μετά οι μελωδίες, και στο τελευταίο beat το μπάσο.",
    borrowed_drop: "Ακούς το break ή το build-up (το ανέβασμα) αυτού που φεύγει, και μετά σκάει το άλλο κομμάτι.",
    cut_on_one: "Ένα beat σιωπής και μετά όλο το επόμενο. Πρέπει να ακούγεται σαν απόφαση, όχι σαν λάθος.",
    echo_tail: "Η ηχώ γεμίζει το κενό. Αν ακούς δύο ρυθμούς μαζί, κάτι δεν πάει καλά.",
    short_lull: "Το groove αδυνατίζει, ένα beat σιωπής, και μετά όλο το μπάσο του επόμενου.",
    fade: "Αν το μπάσο θολώνει, παίζουν δύο μπάσα μαζί: δοκίμασε «Αλλαγή μπάσου».",
    afterglow: "Στη μέση το μπάσο χάνεται για λίγο, όσο αλλάζουν τα δύο.",
  },
  avoidWhen: {
    bass_swap: "το επόμενο έχει μπάσο από την αρχή του.",
    journey: "θέλεις μπάσο χωρίς διακοπή: εδώ λείπει για λίγο.",
    top_first: "τα κλειδιά συγκρούονται: οι μελωδίες παίζουν μαζί.",
    borrowed_drop: "αυτό που φεύγει δεν έχει drop προς το τέλος του.",
    cut_on_one: "το set κυλάει αργά, κάτω από 143 BPM.",
    echo_tail: "tempo και κλειδιά ταιριάζουν: κόβεις μια ροή που θα κρατούσε.",
    short_lull: "το επόμενο μπαίνει μαλακά: η παύση ακούγεται σαν κενό.",
    fade: "παίζει μπάσο και στα δύο.",
    afterglow: "δεν θέλεις να φύγει καθόλου το μπάσο.",
  },
} as const;

export interface StretchChip { tone: "amber" | "rose"; label: string; title: string }
/**
 * The warning chip for a pair whose tempos are `dev` apart (`tempoDeviation`): rose above the 16 % limit, where no
 * tempo match happens; amber above 8 % when the match is on. None for «Χωρίς μετάβαση».
 */
export function stretchChip(dev: number | null, params: Pick<TransitionParams, "preset" | "tempo_match">): StretchChip | null {
  if (dev == null || params.preset === "none") return null;
  const pct = Math.round(dev * 100);
  if (dev > MAX_TEMPO_DEVIATION) return { tone: "rose", label: "Χωρίς ταίριασμα tempo", title: `Τα tempo απέχουν ${pct}%, πάνω από το όριο 16%: κάθε κομμάτι παίζει στο δικό του tempo` };
  if (params.tempo_match && dev > STRETCH_WARN) return { tone: "amber", label: `Stretch ${pct}%`, title: `Το επόμενο κομμάτι αλλάζει tempo κατά ${pct}% για να ταιριάξει` };
  return null;
}

const bars = (n: number) => `${Math.round(n)} bars`;
/** The checker's chips (`transitionFlags`), in the stretch chip's look: each title says what it means and what to do. */
export function flagChips(f: Partial<TransitionFlags>): StretchChip[] {
  const chips: StretchChip[] = [];
  if (f.bassBars != null) chips.push({ tone: "amber", label: "Δύο μπάσα μαζί", title: `Για περίπου ${bars(f.bassBars)} ακούγονται μαζί τα μπάσα και των δύο κομματιών και το μείγμα θολώνει: διάλεξε στο EQ μια «Εναλλαγή μπάσων» ή μίκρυνε τη μετάβαση` });
  if (f.offPhrase) chips.push({ tone: "amber", label: "Εκτός φράσης", title: "Οι φράσεις των δύο κομματιών (ανά 8 bars) δεν ξεκινούν μαζί μέσα στη μετάβαση: μετακίνησε την είσοδο ή το παράθυρο ή άναψε «Χρονισμός από τη δομή»" });
  if (f.keyBars != null) chips.push({ tone: "amber", label: "Απότομη αλλαγή τονικότητας", title: `Τα κλειδιά των δύο κομματιών δεν ταιριάζουν στον τροχό Camelot και ακούγονται μαζί για περίπου ${bars(f.keyBars)}: μίκρυνε τη μετάβαση, διάλεξε τύπο με λιγότερη επικάλυψη ή βάλε ανάμεσα ένα track-γέφυρα` });
  return chips;
}

export const reasonLabel =(code: string): string | null => (REASON_LABELS as Record<string, string>)[code] ?? null;

/** «ίδιο κλειδί · κοντινό BPM»: why Auto chose its preset. Unknown codes are dropped, never shown raw. */
export const describeAuto = (reasons: readonly string[]) =>
  reasons.map(reasonLabel).filter((label): label is string => label !== null).join(" · ");

/** «Αυτόματο · Ανάμειξη» for an Auto row, otherwise the preset's own name. */
export const presetLabel = (preset: Preset, resolved: NamedPreset | null) =>
  preset === "auto" && resolved ? `${PRESET_LABELS.auto} · ${PRESET_LABELS[resolved]}` : PRESET_LABELS[preset];

/** The picker's heading: «Αυτόματο → Ανάμειξη» for an Auto row with a resolved type, otherwise the preset's own name, with its description. */
export const presetHeading = (preset: Preset, resolved: NamedPreset | null): { name: string; blurb: string } => {
  if (preset === "custom") return { name: PRESET_LABELS.custom, blurb: EDITOR_COPY.customBlurb };
  const name = preset === "auto" && resolved ? `${PRESET_LABELS.auto} → ${PRESET_LABELS[resolved]}` : PRESET_LABELS[preset];
  return { name, blurb: PRESET_BLURBS[preset] };
};
