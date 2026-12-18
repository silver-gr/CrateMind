// Greek UI copy for transitions (plan Appendix B). Never show a preset, curve or reason key: go through here.
import type { TransitionFlags } from "./flags";
import { MAX_TEMPO_DEVIATION, STRETCH_WARN } from "./planner";
import type { EqCurve, FilterCurve, LoopBeats, NamedPreset, Preset, ReasonCode, TransitionParams, VolumeCurve } from "./types";

export const PRESET_LABELS: Record<Preset, string> = {
  auto: "Αυτόματο", custom: "Προσαρμογή", fade: "Ξεθώριασμα", rise: "Άνοδος", blend: "Ανάμειξη", wave: "Κύμα",
  melt: "Λιώσιμο", slam: "Κόψιμο", dissolve: "Διάλυση", surge: "Έκρηξη", afterglow: "Απόηχος",
  echo_out: "Έξοδος με echo", long_blend: "Μακριά ανάμειξη", lull_drop: "Ηρεμία και drop", band_by_band: "Μία ζώνη τη φορά",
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
  none: "Cut στο τέλος, χωρίς επικάλυψη",
};

export const PRESET_GROUP_LABELS = {
  general: "Γενικά",
  smooth: "Ομαλές",
  eq: "Με EQ",
  bothFilters: "Φίλτρο και στα δύο",
  oneFilter: "Φίλτρο στο ένα",
  cuts: "Κοφτές",
} as const;

export const VOLUME_LABELS: Record<VolumeCurve, string> = {
  smooth: "Ομαλό crossfade", overlap: "Επικάλυψη", fade_fade: "Fade in / fade out", cut_fade: "Cut in / fade out",
  fade_cut: "Fade in / cut out", center_cut: "Κεντρικό cut", linear: "Γραμμικό crossfade", fade_fast: "Fade in / γρήγορο out",
  echo_out: "Echo και cut στη μέση", lull_drop: "Ηρεμία και είσοδος στο τέλος",
};

export const EQ_LABELS: Record<EqCurve, string> = {
  bass_swap_center: "Εναλλαγή μπάσων στο κέντρο", bass_swap_end: "Εναλλαγή μπάσων στο τέλος",
  bass_swap_start: "Εναλλαγή μπάσων στην αρχή", three_band: "Fade 3 ζωνών", bass_cut_quick: "Γρήγορο κόψιμο μπάσων",
  bass_cut_long: "Αργό κόψιμο μπάσων", fade_out_start: "Fade out από την αρχή", bass_fade_out: "Fade out μπάσων",
  bass_swap_staged: "Σταδιακά: μπάσα στη μέση, μεσαία και πρίμα στο τέλος",
  band_by_band: "Μία ζώνη τη φορά: πρίμα, μεσαία, μπάσα στο τέλος", none: "Καμία",
};

export const FILTER_LABELS: Record<FilterCurve, string> = {
  lpf_out: "LP έξοδος", lpf_in: "LP είσοδος", lpf_in_lpf_out: "LP είσοδος / LP έξοδος", lpf_in_hpf_out: "LP είσοδος / HP έξοδος",
  hpf_out: "HP έξοδος", hpf_in: "HP είσοδος", hpf_in_hpf_out: "HP είσοδος / HP έξοδος", hpf_in_lpf_out: "HP είσοδος / LP έξοδος",
  hpf_half_out: "HP μισή έξοδος", none: "Κανένα",
};

export const REASON_LABELS: Record<ReasonCode, string> = {
  same_key: "ίδιο κλειδί", adjacent_key: "γειτονικό κλειδί", relative_key: "σχετικό κλειδί", key_clash: "ασύμβατα κλειδιά",
  key_unknown: "άγνωστο κλειδί", texture_pair: "και τα δύο «υφή»", bpm_close: "κοντινό BPM", bpm_far: "μακρινό BPM", bpm_out_of_range: "BPM εκτός εύρους pitch",
  bpm_unknown: "άγνωστο BPM", profile_cut: "το προφίλ επιτρέπει cut",
  no_grid: "χωρίς beatgrid", no_room: "δεν χωρά παράθυρο", exit_cue: "από το exit cue", entry_cue: "στο entry cue",
  grid_estimated: "εκτιμώμενο grid", structure_out: "έξοδος από τη δομή", structure_in: "είσοδος από τη δομή",
  structure_intro: "με εισαγωγή πριν το μπάσο", intro_skipped: "χωρίς εισαγωγή",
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
  echoOut: "Το κομμάτι που φεύγει παίζει μόνο του, η ηχώ του δυναμώνει στα τελευταία beats και στη μέση του παραθύρου κόβεται: το επόμενο κομμάτι ακούγεται από εκεί, πάνω στην ουρά της ηχούς",
  echoNoFx: "Τα εφέ δεν είναι διαθέσιμα: αυτή η μετάβαση θα παίξει ως απλό cut στη μέση του παραθύρου, χωρίς ηχώ",
  longBlend: "Μεγάλη επικάλυψη 32 bars: το επόμενο κομμάτι μπαίνει χωρίς μπάσα, τα μπάσα αλλάζουν στη μέση και τα μεσαία και τα πρίμα του κομματιού που φεύγει σβήνουν τελευταία",
  lullDrop: "Το κομμάτι που φεύγει αδυνατίζει (ένα φίλτρο του κόβει τα μπάσα) και χαμηλώνει ως ένα bar ηρεμίας, και το επόμενο κομμάτι μπαίνει με όλη του την ένταση στο τέλος του παραθύρου: με «Χρονισμός από τη δομή» εκεί πέφτει και το πρώτο του μπάσο",
  bandByBand: "Οι ζώνες του EQ αλλάζουν μία μία: πρώτα τα πρίμα, μετά τα μεσαία, και τα μπάσα αλλάζουν μαζί στο τέλος του παραθύρου, ώστε να μην ακούγονται ποτέ δύο μπάσα μαζί",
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
  anchored: "Η μετάβαση έχει δικό της παράθυρο", firstBass: "Πρώτο μπάσο", bassEnd: "Τέλος μπάσου",
} as const;

/** What the structure decided for a pair, from the planner's reasons; `anchored`: the draft holds both anchors. */
export const structureHint = (reasons: readonly string[], anchored: boolean, intro?: number): string => {
  if (anchored) return STRUCTURE_COPY.anchored;
  const incoming = reasons.includes("structure_in") && reasons.includes("structure_intro") && intro != null ? STRUCTURE_COPY.inIntro(intro)
    : reasons.includes("structure_in") ? STRUCTURE_COPY.inBass : STRUCTURE_COPY.inSame;
  return `${reasons.includes("structure_out") ? STRUCTURE_COPY.outPhrase : STRUCTURE_COPY.outSame} · ${incoming}${reasons.includes("intro_skipped") ? ` · ${STRUCTURE_COPY.introSkipped}` : ""}`;
};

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
