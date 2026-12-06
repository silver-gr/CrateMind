// «Λεξικό όρων» (/glossary): the terms the app uses, in plain Greek. Each entry says what the term is, what you hear or
// see, and what to do about it in CrateMind. Numbers must match the code (Auto Gain in services/playback_loudness.py, the
// mixer in lib/mixer.ts, the limiters in lib/audio/masterBus.ts, the transition chips in lib/transitions/planner.ts, the
// meter's peak hold in lib/masterMeter.ts, the facts row in lib/deckFacts.ts).
// Text between backticks is search syntax, shown as code. `id` is the anchor other pages link to (/glossary#lufs).
import { statusLabel } from "./labels";
import type { LibraryProfile } from "./prefs";
import { normalizeSearch } from "./settingsSections";
import { optionKeyName } from "./tagKeys";
import {
  BANDS, FLOOR_RISK_LABEL, FLOOR_RISK_MEANING, OLD_ROLE_LABEL, RISK_WEIRDNESS_MIN, ROLE_FIELD_MEANING, ROLE_LABEL,
  ROLE_MEANING, ROLE_VALUES, SCALE_MEANING, STATUS_FIELD_MEANING, STATUS_MEANING, VOICE_FIELD_MEANING, VOICE_LABEL,
  VOICE_MEANING, VOICE_VALUES, bandRange, type BandScale,
} from "./tasteProfile";
import { STATUS_VALUES } from "./types";

export interface GlossaryTerm {
  id: string;
  term: string;
  /** Other words people search with; not shown. */
  aka?: string;
  /** The three texts. A line break (\n) starts a new line on the page: only for an entry too long to read as one block. */
  what: string;
  hear: string;
  act: string;
  /** Related entries, by id. */
  see?: string[];
  /** A term of the DJ profile only: left out of the therapy profile's glossary. */
  djOnly?: true;
}

// The «MAX» sentence of the safety limiter's entry; it and the Maximizer entry exist only where the Maximizer is built in.
const MAX_SENTENCE = " Όσο το «MAX» είναι ανοιχτό, κάνει αυτό τη δουλειά του limiter ασφαλείας.";

// The taste profile's entries (DJ profile only). Their words come from lib/tasteProfile.ts, so a band's name or meaning
// is written once and the controls, their tooltips and these entries cannot drift apart.
const lines = (rows: readonly { name: string; meaning: string }[]) => rows.map(row => `${row.name}: ${row.meaning}`).join("\n");

// What reads each band scale in suggestions and «Αυτόματο» (DJ profile; services/recommender.py, set_transitions.py).
const BAND_READERS: Partial<Record<BandScale, string>> = {
  energy: "Στο Set Builder, η «Ενέργεια» στις προτάσεις (Κράτα, Ανέβα, Κατέβα) προτιμά την ίδια ζώνη, μία πάνω ή μία κάτω από το τελευταίο track, μόνο όταν και τα δύο έχουν ενέργεια και είδος ίδιο ή διπλανό.",
  darkness: "Στις προτάσεις, ένα track δύο ή περισσότερες ζώνες πιο φωτεινό ή πιο σκοτεινό από το προηγούμενο χάνει λίγο.",
  melody: "Στις προτάσεις, όταν και τα δύο tracks είναι «υφή» το key μετρά λίγο, και λίγο λιγότερο όταν είναι «υφή» το ένα. Το «Αυτόματο» αναμειγνύει δύο tracks «υφή» ακόμη κι αν τα κλειδιά τους δεν ταιριάζουν. Δεν δείχνεται «Απότομη αλλαγή τονικότητας» ανάμεσα σε δύο tracks «υφή».",
};

function bandTerm(id: BandScale, term: string, aka: string, see: string[], keys: string): GlossaryTerm {
  const ranges = BANDS[id].map((band, i) => `«${band.name}» ${bandRange(id, i + 1).join("–")}`).join(", ");
  return {
    id, term, aka, see, djOnly: true,
    what: SCALE_MEANING[id],
    hear: lines(BANDS[id]),
    act: `Πάτα μια ζώνη για να τη δώσεις και ξανά τη φωτισμένη για να την καθαρίσεις. Μια τιμή που έδωσες παλιότερα στην κλίμακα 1–10 διαβάζεται στη ζώνη της (${ranges}) και δεν ξαναγράφεται. ${BAND_READERS[id] ? `${BAND_READERS[id]} ` : ""}${keys}`,
  };
}

const TASTE_TERMS: readonly GlossaryTerm[] = [
  {
    id: "status",
    term: "Κατάσταση",
    aka: "status banger εγκεκριμένο δοκιμή αποσυρμένο απόφυγε άγνωστο",
    djOnly: true,
    what: STATUS_FIELD_MEANING,
    hear: lines(STATUS_VALUES.map(status => ({ name: statusLabel(status, "dj"), meaning: STATUS_MEANING[status] }))),
    act: "Τη διαλέγεις στο «Κομμάτι» των Αρχείων, στο «Χαρακτηρισμός tracks» και, με τη «Γρήγορη βαθμολογία», κάτω από κάθε deck. Οι προτάσεις για το επόμενο track προτιμούν τα εγκεκριμένα και τα bangers και δεν δείχνουν ποτέ τα αποσυρμένα και τα «απόφυγε». Πλήκτρα W, A, X· στον controller pads 1–3 της ομάδας «Κατάσταση» ή Shift + pads 6–8 της «Βαθμολόγηση».",
    see: ["energy", "floor-risk"],
  },
  bandTerm("energy", "Ενέργεια", "energy ηρεμία ζέσταμα ροή ώθηση αιχμή ζώνη βαθμολογία", ["darkness", "melody", "set-role"],
    `Πλήκτρα 1–5 στο «Χαρακτηρισμός tracks» (${optionKeyName()} + 1–5 όσο ένα deck έχει track)· pads 1–5 της «Βαθμολόγηση».`),
  bandTerm("darkness", "Σκοτεινότητα", "darkness σκοτάδι σκοτεινό φωτεινό πρωινό νυχτερινό ζώνη", ["energy", "melody"],
    "Shift + 1–5· Shift + pads 1–5 της «Βαθμολόγηση»."),
  bandTerm("melody", "Μελωδία", "melody μελωδικό υφή μοτίβα τονικό ζώνη", ["energy", "darkness"],
    `Πλήκτρα 6–8 στο «Χαρακτηρισμός tracks» (${optionKeyName()} + 6–8 όσο ένα deck έχει track), M για μελωδικό, Shift + M για υφή· pads 6–8 της «Βαθμολόγηση».`),
  {
    id: "set-role",
    term: "Ρόλος στο set",
    aka: "role ρόλος άνοιγμα γέφυρα ανάσα κλείσιμο opener bridge closer",
    djOnly: true,
    what: ROLE_FIELD_MEANING,
    hear: lines(ROLE_VALUES.map(role => ({ name: ROLE_LABEL[role], meaning: ROLE_MEANING[role] }))),
    act: `Πάτα ένα ρόλο για να τον δώσεις και ξανά για να τον βγάλεις. Όταν ζητάς γέφυρα ανάμεσα σε δύο tracks, ένα track με ρόλο «γέφυρα» ανεβαίνει λίγο στις προτάσεις. Με «Κατέβα» στις προτάσεις του Set Builder, ένα track με ρόλο «ανάσα» ανεβαίνει λίγο. Οι παλιοί ρόλοι «${OLD_ROLE_LABEL.peak}», «${OLD_ROLE_LABEL.builder}» και «${OLD_ROLE_LABEL.afterhours}» μένουν στα tracks που τους έχουν και βρίσκονται με την αναζήτηση (\`role:peak\`), αλλά δεν προσφέρονται πια. Πλήκτρα O, B, R, L· pads 4–7 της ομάδας «Κατάσταση» (γέφυρα, άνοιγμα, ανάσα, κλείσιμο).`,
    see: ["energy"],
  },
  {
    id: "voice",
    term: "Φωνή",
    aka: "vocal φωνητικό φωνητικά ομιλία samples χωρίς φωνή",
    djOnly: true,
    what: VOICE_FIELD_MEANING,
    hear: lines(VOICE_VALUES.map(voice => ({ name: VOICE_LABEL[voice], meaning: VOICE_MEANING[voice] }))),
    act: "Τη διαλέγεις στα «Προαιρετικά». Η αναζήτηση `vocal:vocal` βρίσκει τα φωνητικά.",
    see: ["floor-risk"],
  },
  {
    id: "floor-risk",
    term: FLOOR_RISK_LABEL,
    aka: "risky ρίσκο ιδιορρυθμία κοινό floor",
    djOnly: true,
    what: FLOOR_RISK_MEANING,
    hear: `Αν δεν έχεις πατήσει ποτέ τον διακόπτη, μια παλιά «Ιδιορρυθμία» ${RISK_WEIRDNESS_MIN} ή πάνω μετρά ως ρίσκο. Μόλις τον πατήσεις, προς οποιαδήποτε πλευρά, μετρά μόνο ο διακόπτης.`,
    act: "Η αναζήτηση `risky` και το έτοιμο φίλτρο «Ρίσκο» βρίσκουν αυτά τα tracks· τα αποσυρμένα και τα «απόφυγε» βρίσκονται με το `status:`.",
    see: ["status", "voice"],
  },
];

const BASE_TERMS: readonly GlossaryTerm[] = [
  {
    id: "db",
    term: "dB (ντεσιμπέλ)",
    aka: "decibel ντεσιμπελ στάθμη",
    what: "Η μονάδα για το πόσο πιο δυνατός ή πιο σιγανός είναι ένας ήχος από έναν άλλον. Τα +6 dB είναι περίπου διπλάσιο σήμα, τα +10 dB ακούγονται περίπου διπλάσια σε ένταση, και 1 dB είναι περίπου η μικρότερη αλλαγή που προσέχει το αυτί.",
    hear: "Οι στάθμες γράφονται ως αρνητικά νούμερα κάτω από το 0 dB, το ψηλότερο που χωράει σε ψηφιακό ήχο: −1 dB είναι λίγο κάτω από την κορυφή, −18 dB πολύ πιο κάτω.",
    act: "Τα knobs TRIM, HIGH, MID και LOW του mixer δείχνουν την τιμή τους σε dB στη θέση του ονόματός τους, όσο ο δείκτης είναι πάνω τους ή τα γυρίζεις. Η ρόδα του ποντικιού τα κινεί βήμα βήμα (με Shift πιο λεπτά) και σταματά στη μέση. Για να ταιριάξεις δύο tracks στο αυτί, κινήσου σε βήματα 1–3 dB.",
    see: ["peak", "gain-trim"],
  },
  {
    id: "peak",
    term: "Peak (κορυφή)",
    aka: "κορυφη true peak",
    what: "Η ψηλότερη στιγμή του ήχου, συνήθως το χτύπημα του kick. Κρατά λίγα χιλιοστά του δευτερολέπτου.",
    hear: "Δεν την ακούς χωριστά. Τη βλέπεις στις μύτες της κυματομορφής και στη στάθμη master, στο κουμπί «Ένταση ακρόασης» της επάνω μπάρας, όπου μια λεπτή γραμμή κρατά για 1 δευτερόλεπτο την ψηλότερη τιμή.",
    act: "Στα Αρχεία, άφησε τον δείκτη πάνω σε μια τιμή της στήλης «LUFS»: δείχνει και την κορυφή του track, για παράδειγμα «κορυφή −0.3 dB». Όσο πιο κοντά στο 0, τόσο λιγότερος χώρος μένει πριν από το clipping.",
    see: ["clipping", "headroom", "lufs"],
  },
  {
    id: "clipping",
    term: "Clipping",
    aka: "παραμόρφωση τρίξιμο κόκκινο",
    what: "Ό,τι συμβαίνει όταν μια κορυφή προσπαθεί να περάσει το 0 dB, το ψηλότερο που χωράει σε ψηφιακό ήχο: η κορυφή του κύματος κόβεται επίπεδη.",
    hear: "Τρίξιμο ή σκληρή παραμόρφωση, κυρίως στα kicks, συχνά όταν δύο tracks παίζουν μαζί σε μια μετάβαση. Στο τέλος μιας εγγραφής set, το μήνυμα λέει αν τα δύο decks μαζί έκαναν clipping.",
    act: "Άνοιξε Auto Gain και «Audio Limiter» από το «Ένταση ακρόασης». Αν συνεχίζει, χαμήλωσε λίγο το TRIM ή τα faders αντί να ανεβάζεις το EQ.",
    see: ["headroom", "auto-gain", "safety-limiter"],
  },
  {
    id: "headroom",
    term: "Headroom",
    aka: "περιθώριο χώρος",
    what: "Ο άδειος χώρος ανάμεσα στην πιο δυνατή κορυφή σου και στο 0 dB.",
    hear: "Χωρίς headroom, δύο kicks που πέφτουν μαζί σε μια μετάβαση περνούν την κορυφή και κάνουν clipping: δύο kicks μαζί προσθέτουν έως 6 dB.",
    act: "Το Auto Gain τον φτιάχνει μόνο του: φέρνει τα tracks στα −18 LUFS, οπότε όλα ακούγονται πιο σιγά. Αυτό είναι σκόπιμο. Δυνάμωσε τα ηχεία ή τον ενισχυτή σου, όχι την ένταση της εφαρμογής.",
    see: ["auto-gain", "clipping"],
  },
  {
    id: "lufs",
    term: "LUFS",
    aka: "ακουστή ένταση loudness μέση ένταση",
    what: "Μέτρο για το πόσο δυνατά ακούγεται ένα track κατά μέσο όρο, σε όλη του τη διάρκεια. Λιγότερο αρνητικό σημαίνει πιο δυνατό: −8 LUFS είναι ένα δυνατό club master, −14 είναι ό,τι στοχεύουν οι υπηρεσίες streaming, −18 είναι σιγανό.",
    hear: "Δύο tracks με την ίδια κορυφή μπορεί να απέχουν πολλά LUFS: το ένα ακούγεται γεμάτο και δυνατό, το άλλο λεπτό και μακρινό.",
    act: "Η στήλη «LUFS» των Αρχείων δείχνει το νούμερο κάθε track. Η αναζήτηση `lufs:-12-` βρίσκει τα tracks στα −12 ή πιο σιγανά, και η `lufs:-8+` τα −8 ή πιο δυνατά. Η μέτρηση γίνεται με την ανάλυση στις Ρυθμίσεις › Ανάλυση, «BPM & Key».",
    see: ["auto-gain", "peak"],
  },
  {
    id: "gain-trim",
    term: "Gain και trim",
    aka: "gain trim κέρδος ένταση deck",
    what: "Gain είναι μια απλή αλλαγή έντασης: ανεβάζει ή κατεβάζει όλο το track και τίποτε άλλο. Trim είναι το knob που το κάνει με το χέρι σε κάθε deck, πριν από το EQ και το fader.",
    hear: "Μόνο πιο δυνατά ή πιο σιγά. Ο χαρακτήρας του ήχου δεν αλλάζει.",
    act: "Το knob TRIM στο mixer πηγαίνει από −12 έως +12 dB. Με Auto Gain ανοιχτό, άφησέ το στη μέση και γύρισέ το μόνο για ένα track που ακούγεται ακόμα πιο σιγανό από το άλλο deck.",
    see: ["auto-gain", "db"],
  },
  {
    id: "auto-gain",
    term: "Auto Gain",
    aka: "αυτόματη ένταση κανονικοποίηση normalization",
    what: "Μετρά κάθε track μία φορά (LUFS και κορυφή) και του δίνει μία τιμή gain για όλη του τη διάρκεια, ώστε όλα τα tracks να παίζουν εξίσου δυνατά. Είναι σαν να γυρίζεις το TRIM μία φορά, σωστά.",
    hear: "Όλα ακούγονται πιο σιγά μόλις το ανοίξεις: στοχεύει στα −18 LUFS, και τα περισσότερα masters είναι πολύ πιο δυνατά. Ένα σιγανό track με ψηλές κορυφές μένει λίγο πιο σιγανό, γιατί το Auto Gain δεν το ανεβάζει ποτέ τόσο ώστε η κορυφή του να περάσει τα −1 dB.",
    act: "Άνοιξέ το από το κουμπί «Ένταση ακρόασης» στην επάνω μπάρα του παραθύρου, ή στις Ρυθμίσεις › Ήχος, «Ένταση ακρόασης». Εκεί φαίνεται και το gain που πήρε το track που παίζει. Η αλλαγή μένει από −24 έως +12 dB. Κράτα το πάντα ανοιχτό.",
    see: ["lufs", "headroom", "gain-trim"],
  },
  {
    id: "limiter",
    term: "Limiter («Audio Limiter»)",
    aka: "audio limiter περιοριστής οροφή",
    what: "Ένα εργαλείο που χαμηλώνει την ένταση για μια στιγμή όταν μια κορυφή θα περνούσε ένα όριο, την «οροφή», και μετά την αφήνει να επιστρέψει. Το «Audio Limiter» δουλεύει σε κάθε deck χωριστά, με οροφή −1 dB, και κοιτάζει 5 χιλιοστά του δευτερολέπτου μπροστά, ώστε να χαμηλώνει ομαλά.",
    hear: "Τις περισσότερες ώρες τίποτα: με Auto Gain και mastered tracks σχεδόν δεν δουλεύει. Ξεκινά όταν σπρώχνεις ένα deck, για παράδειγμα με μεγάλο ανέβασμα στο EQ ή το TRIM ψηλά. Αν δουλεύει πολύ για ώρα, ο ήχος γίνεται πιο πυκνός και το kick χάνει λίγο από το χτύπημά του.",
    act: "Άνοιξέ το από το «Ένταση ακρόασης», μαζί με το Auto Gain, και άφησέ το ανοιχτό ως δίχτυ ασφαλείας.",
    see: ["safety-limiter", "maximizer", "auto-gain"],
  },
  {
    id: "safety-limiter",
    term: "Limiter ασφαλείας και «LIM»",
    aka: "lim master limiter ασφαλείας",
    what: "Ένας δεύτερος limiter, πάντα ανοιχτός, στο master: το άθροισμα των δύο decks που πηγαίνει στα ηχεία και στην εγγραφή. Έχει την ίδια οροφή, −1 dB, και κανέναν διακόπτη.",
    hear: "Τίποτα, μέχρι το άθροισμα να φτάσει την οροφή. Τότε ανάβει το «LIM» δίπλα στη στάθμη master, στην επάνω μπάρα του παραθύρου: ο limiter χαμηλώνει τον ήχο εκείνη τη στιγμή, για να μη βγει παραμόρφωση.",
    act: "Ένα «LIM» που ανάβει πού και πού σε μια μετάβαση είναι εντάξει. Αν μένει αναμμένο, χαμήλωσε λίγο τα faders ή το TRIM, ή άνοιξε το Auto Gain." + MAX_SENTENCE,
    see: ["limiter", "clipping", "maximizer"],
  },
  {
    id: "outside-master",
    term: "«εκτός master»",
    aka: "εκτος master ένα deck εγγραφή rec στάθμη",
    what: "Master είναι ο δρόμος από τον οποίο περνά ο ήχος των decks πριν φτάσει στα ηχεία, στη στάθμη master και στην εγγραφή. Με ένα μόνο deck, το track παίζει κατευθείαν στα ηχεία, έξω από αυτόν τον δρόμο, μέχρι να ανοίξεις το Auto Gain ή το «Audio Limiter».",
    hear: "Ακούγεται κανονικά. Όμως η στάθμη master δεν το βλέπει και μια εγγραφή δεν θα το έπιανε, γι' αυτό η επάνω μπάρα γράφει «εκτός master» δίπλα στη στάθμη και το REC είναι αχνό.",
    act: "Πριν από μια εγγραφή, άνοιξε το δεύτερο deck, ή άνοιξε το Auto Gain ή το «Audio Limiter» από το «Ένταση ακρόασης» και φόρτωσε ξανά το track. Μέχρι τότε το REC δεν ξεκινά και λέει γιατί.",
    see: ["auto-gain", "limiter", "safety-limiter"],
  },
  {
    id: "maximizer",
    term: "Maximizer («MAX»)",
    aka: "max μαξιμάιζερ στόχος έντασης",
    what: "Ένας limiter που δουλεύει συνεχώς και σκόπιμα, στο master: πιέζει κάτω τις κορυφές και ανεβάζει όλο τον υπόλοιπο ήχο, ώστε η μίξη να ακούγεται πιο δυνατή.",
    hear: "Το kick χάνει λίγο από το χτύπημά του, οι ήσυχες λεπτομέρειες ανεβαίνουν και η μίξη ακούγεται πιο πυκνή και πιο επίπεδη. Αν το παρακάνεις, η ένταση «ανασαίνει» με το kick ή παραμορφώνει. Η μικρή μπάρα δίπλα στο «MAX» δείχνει πόσο χαμηλώνει εκείνη τη στιγμή.",
    act: "Υπάρχει μόνο σε προσωπικές εκδόσεις του CrateMind. Για mastered tracks άφησέ το κλειστό. Αν το ανοίξεις: «Στόχος έντασης» από −18 έως −6 LUFS (αρχικά −9) και «Οροφή» από −3 έως 0 dB (αρχικά −1). Σύγκρινε στην ίδια ένταση ηχείων, γιατί το πιο δυνατό ακούγεται πάντα καλύτερο στην αρχή.",
    see: ["limiter", "lufs"],
  },
  {
    id: "eq",
    term: "EQ και LOW kill zone",
    aka: "ισοσταθμιστής equalizer high mid low μπάσα kill",
    what: "Το EQ χωρίζει τον ήχο σε τρεις ζώνες, πρίμα (HIGH), μεσαίες (MID) και μπάσα (LOW), και σου επιτρέπει να χαμηλώσεις ή να ανεβάσεις την καθεμία, από −26 έως +6 dB. Το τελευταίο 15 % της διαδρομής του LOW προς τα αριστερά είναι η «kill zone»: εκεί τα μπάσα κόβονται εντελώς.",
    hear: "Με το LOW αριστερά το track χάνει το kick και το μπάσο και μένει το πάνω μέρος του. Τέρμα αριστερά τα μπάσα σβήνουν τελείως και το knob γράφει «Κομμένο».",
    act: "Σε μια μετάβαση, φέρε το νέο track με το LOW κομμένο και άλλαξε τα μπάσα στην αρχή μιας φράσης: ανέβασε το LOW του νέου και κατέβασε του παλιού μαζί. Δύο μπάσα μαζί θολώνουν τη μίξη. Στις μεταβάσεις ενός set, οι καμπύλες «Εναλλαγή μπάσων» το κάνουν μόνες τους.",
    see: ["filter", "phrase"],
  },
  {
    id: "filter",
    term: "Filter (LP / HP)",
    aka: "φίλτρο low-pass high-pass lowpass highpass",
    what: "Ένα knob (FILTER) που κόβει τον ήχο από τη μία άκρη. Αριστερά είναι low-pass (LP): κρατά τα χαμηλά και κόβει τα ψηλά. Δεξιά είναι high-pass (HP): κρατά τα ψηλά και κόβει τα χαμηλά. Στη μέση είναι κλειστό.",
    hear: "Με LP ο ήχος γίνεται θαμπός, σαν να έρχεται από τον διπλανό χώρο. Με HP γίνεται λεπτός, χωρίς kick. Όσο πιο μακριά από τη μέση, τόσο πιο έντονο.",
    act: "Γύρισε το FILTER αργά προς τη μία πλευρά για να βγάλεις ένα track ή για να χτίσεις ένταση πριν από ένα drop, και μετά φέρ' το πίσω στη μέση («Κλειστό»). Στις μεταβάσεις ενός set, τύποι όπως «Άνοδος» και «Λιώσιμο» το κάνουν μόνοι τους.",
    see: ["eq", "crossfader"],
  },
  {
    id: "resonance",
    term: "Αιχμή (resonance)",
    aka: "resonance ρεζονάνς αιχμή φίλτρου q σφύριγμα",
    what: "Μια ενίσχυση ακριβώς στη συχνότητα όπου κόβει ένα φίλτρο. Στα εφέ Lowpass, Highpass και Auto Filter τη ρυθμίζει ο slider «Αιχμή» στη σειρά εφέ.",
    hear: "Χωρίς αιχμή το φίλτρο κόβει καθαρά. Με πολλή αιχμή σφυρίζει εκεί που κόβει, και το σφύριγμα ανεβαίνει ή κατεβαίνει όσο γυρίζεις το WET.",
    act: "Σύρε τον slider, ή γύρισε το BEATS του controller στο Lowpass και στο Highpass. Το σημάδι πάνω στη γραμμή είναι η αρχική θέση, όπου το εφέ ακούγεται όπως πάντα: διπλό κλικ σε φέρνει πίσω εκεί.",
    see: ["filter", "eq"],
  },
  {
    id: "crossfader",
    term: "Crossfader",
    aka: "κροσφέιντερ μίξη decks",
    what: "Ο οριζόντιος slider ανάμεσα στα δύο decks: πόσο ακούγεται το Deck A και πόσο το Deck B.",
    hear: "Στη μέση ακούγονται και τα δύο decks ολόκληρα. Όσο τον πας προς τη μία άκρη, το άλλο deck σβήνει.",
    act: "Άφησέ τον στη μέση και κάνε τις μεταβάσεις με το fader κάθε deck, που ελέγχεται πιο ακριβώς. Με τον crossfader κάνεις γρήγορα περάσματα από το ένα deck στο άλλο. Στις Ρυθμίσεις › Decks γίνεται «Απότομος» ή «Ανενεργός», ώστε ένα τυχαίο άγγιγμα να μην κόβει deck.",
    see: ["eq", "filter"],
  },
  {
    id: "beat-bar",
    term: "Beat και bar",
    aka: "χτύπος μέτρο μπιτ",
    what: "Beat είναι ένα χτύπημα του ρυθμού, στο psytrance σχεδόν πάντα ένα kick. Bar (μέτρο) είναι 4 beats στη σειρά. Οι φράσεις, τα loops και οι μεταβάσεις μετριούνται σε beats και bars.",
    hear: "Μέτρα «1, 2, 3, 4» πάνω στο kick: κάθε «1» είναι η αρχή ενός bar.",
    act: "Όταν ένα track έχει beatgrid, η κυματομορφή του deck δείχνει μια γραμμή σε κάθε beat και πιο έντονες γραμμές στην αρχή των bars.",
    see: ["bpm", "beatgrid", "phrase"],
  },
  {
    id: "bpm",
    term: "BPM",
    aka: "tempo ταχύτητα beats per minute",
    what: "Beats ανά λεπτό: η ταχύτητα ενός track. Το tempo ενός deck είναι το BPM του track επί τη θέση του pitch fader.",
    hear: "Δύο tracks με διαφορετικό BPM, όταν παίζουν μαζί, «καλπάζουν»: τα kicks τους απομακρύνονται όλο και περισσότερο.",
    act: "Το CrateMind μετρά το BPM με την ανάλυση στις Ρυθμίσεις › Ανάλυση, «BPM & Key». Αν βγει διπλάσιο ή μισό (290 αντί για 145), διόρθωσέ το με «×½» ή «×2» στο deck, στον «Χαρακτηρισμό tracks» ή στην κάρτα του track στα Αρχεία. Αναζήτηση: `bpm:140-146`.",
    see: ["beat-bar", "sync", "stretch"],
  },
  {
    id: "beatgrid",
    term: "Beatgrid και downbeat",
    aka: "grid πλέγμα ντάουνμπιτ",
    what: "Το beatgrid είναι ο χάρτης με το πού πέφτει κάθε beat μέσα στο track. Downbeat είναι το πρώτο beat ενός bar. Το CrateMind φτιάχνει δικό του beatgrid από τον ήχο. Αν δεν είναι αρκετά σίγουρο γι' αυτό, χρησιμοποιεί το beatgrid του djay, όταν το έχεις εισαγάγει.",
    hear: "Με σωστό grid, το Sync βάζει τα kicks των δύο decks ακριβώς μαζί. Με λάθος downbeat, τα kicks πέφτουν μαζί αλλά οι φράσεις των δύο tracks όχι.",
    act: "Αν οι γραμμές των bars δεν πέφτουν στο «1», σταμάτα στο σωστό σημείο και πάτα «Ορισμός» στο DOWNBEAT, πάνω στην κυματομορφή του deck. Τα ◀ ▶ το μετακινούν ένα beat και το ↺ το επαναφέρει. Η αλλαγή μένει στο CrateMind και δεν αγγίζει ποτέ το djay. Ένα track χωρίς beatgrid (ούτε του CrateMind ούτε του djay) παίρνει μια εκτίμηση από το BPM και το πρώτο cue εισόδου (η κυματομορφή γράφει «εκτίμηση»): εκεί το bar 1 είναι μάντεμα, οπότε το hover πάνω στη μικρή κυματομορφή βάζει «≈» μπροστά από τα bars και η γραμμή κάτω από τις κυματομορφές δεν μετρά bars ως το επόμενο μέρος. Ένα downbeat με «Ορισμός» κάνει την εκτίμηση αξιόπιστη. Όταν το CrateMind δεν είναι σίγουρο ποιο beat είναι το 1, οι αριθμοί των bars στην κυματομορφή γράφουν «?» (π.χ. «12?») και το DOWNBEAT γράφει «DOWNBEAT ?»: άκου και, αν χρειάζεται, πάτα «Ορισμός».",
    see: ["beat-bar", "sync", "quantize"],
  },
  {
    id: "phrase",
    term: "Φράση και μέρη (intro, build-up, drop, break)",
    aka: "phrase φράσεις δομή section intro break drop outro build-up buildup breakdown",
    what: "Φράση είναι ένα κομμάτι 8 bars (32 beats): η μουσική αλλάζει σχεδόν πάντα στην αρχή μιας φράσης. Τα μέρη ενός track είναι η intro (η αρχή, συχνά χωρίς μπάσο), το break (το μπάσο σταματά και η ένταση πέφτει), το build-up (kick και μπάσο παίζουν πιο συγκρατημένα και οδηγούν στο drop) και το drop (το kick και το μπάσο μπαίνουν με όλο τους το βάρος, μετά από ένα build-up ή ένα break).",
    hear: "Μια μετάβαση που ξεκινά στην αρχή φράσης ακούγεται φυσική. Μια μετάβαση που ξεκινά στη μέση μιας φράσης ακούγεται σαν να σκοντάφτει.",
    act: "Η προβολή Phrase Finder των Αρχείων δείχνει τα μέρη με και χωρίς μπάσο και τις γραμμές των φράσεων, και η κυματομορφή του deck δείχνει τις ίδιες γραμμές. Ένα «Build-up» είναι μπάσο που κινείται λιγότερο από το μπάσο αμέσως μετά, ή που είναι πιο χαμηλό και ανεβαίνει ως εκεί· το «Drop» είναι το μέρος που το ακολουθεί, και από εκεί μετριούνται οι φράσεις. Το «Πρώτο μπάσο» είναι το πρώτο drop, όχι το build-up πριν από αυτό. Κάτω από τις δύο κυματομορφές, κάθε deck γράφει πόσα bars μένουν ως το επόμενο μέρος, για παράδειγμα «16 bars → Break» ή «8 bars → Drop» (στο τελευταίο μέρος «Τέλος», και σε track χωρίς μετρημένα μέρη η επόμενη «Φράση»). Από τα 8 bars και κάτω το νούμερο γίνεται πορτοκαλί. Στο παράθυρο μιας μετάβασης, το «Χρονισμός από τη δομή» βάζει τις μεταβάσεις του set πάνω στις φράσεις. Η ένδειξη «Εκτός φράσης» σε μια μετάβαση σημαίνει ότι οι φράσεις των δύο tracks δεν ξεκινούν μαζί.",
    see: ["beat-bar", "hot-cue", "eq"],
  },
  {
    id: "key",
    term: "Key και τροχός Camelot",
    aka: "τονικότητα κλειδί camelot αρμονία harmonic",
    what: "Το key είναι η τονικότητα του track: σε ποια νότα «κάθεται» η μελωδία και αν είναι μείζονα ή ελάσσονα. Ο τροχός Camelot γράφει κάθε key με έναν αριθμό από 1 έως 12 και ένα γράμμα: A για ελάσσονα, B για μείζονα.",
    hear: "Δύο tracks σε ταιριαστά keys ακούγονται αρμονικά μαζί. Σε κλειδιά που δεν ταιριάζουν, οι μελωδίες τους συγκρούονται και η μίξη ακούγεται φάλτσα.",
    act: "Ταιριάζουν το ίδιο key, ένα βήμα πάνω ή κάτω με το ίδιο γράμμα (8A με 7A ή 9A), και ο ίδιος αριθμός με το άλλο γράμμα (8A με 8B). Η προβολή Key & Harmony των Αρχείων δείχνει τον τροχό, και η αναζήτηση `key:8A,9A,7A,8B` βρίσκει όσα ταιριάζουν με ένα 8A. Αν διαλέξεις key με το χέρι (το μολύβι δίπλα στο key, στην κάρτα του κομματιού), μετράει αυτό, πάνω από όλα τα άλλα. Αλλιώς το key έρχεται πρώτα από το αρχείο. Αλλιώς δείχνει το key στο οποίο συμφωνούν δύο από τις τρεις αναλύσεις (CrateMind, djay, Traktor). Όταν διαφωνούν, το key έχει το σημάδι του αβέβαιου.",
    see: ["stretch"],
  },
  {
    id: "sync",
    term: "Sync και beat lock («Sync ÷2»)",
    aka: "συγχρονισμός κλείδωμα beat lock ÷2 ×2",
    what: "Το Sync φέρνει το tempo ενός deck στο tempo του άλλου και βάζει τα beats του πάνω στα beats του άλλου. Όσο μένει πατημένο, το deck μένει κλειδωμένο εκεί: αυτό είναι το beat lock.",
    hear: "Τα kicks των δύο tracks πέφτουν μαζί και μένουν μαζί, χωρίς να «καλπάζουν».",
    act: "Πάτα «Sync» στο deck που μπαίνει και ξαναπάτα για να το αφήσεις. Αν χρειαστεί, το εύρος του pitch fader ανεβαίνει μόνο του (8 → 16 → 50 %). Το «÷2» δίπλα στο Sync σημαίνει ότι το BPM του track είναι γραμμένο στο διπλάσιο από του άλλου deck (290 απέναντι σε 145): το Sync ταιριάζει το μισό του, ώστε το track να παίζει κανονικά. Το «×2» είναι το αντίστροφο. Για μόνιμη διόρθωση, πάτα «×½» ή «×2» στο BPM του track.",
    see: ["bpm", "beatgrid", "quantize"],
  },
  {
    id: "quantize",
    term: "Quantize («Q»)",
    aka: "q κβαντισμός κούμπωμα snap",
    what: "Με το Quantize ανοιχτό, τα loops και τα hot cues «κουμπώνουν» στο πιο κοντινό beat, ακόμα κι αν πάτησες λίγο νωρίς ή λίγο αργά.",
    hear: "Ένα loop που επαναλαμβάνεται χωρίς σκόνταμμα, και ένα άλμα σε hot cue που δεν χαλάει τον ρυθμό με το άλλο deck.",
    act: "Πάτα «Q» κάτω από τις κυματομορφές, στη μέση της σειράς με τα στοιχεία των decks, δίπλα στα μικρά κουμπιά της προβολής (σε πολύ χαμηλό παράθυρο, στη μέση του mixer). Δουλεύει μόνο σε tracks με αξιόπιστο beatgrid· σε όσα δεν έχουν, τίποτα δεν κουμπώνει.",
    see: ["loop", "hot-cue", "beatgrid"],
  },
  {
    id: "loop",
    term: "Loop",
    aka: "λούπα επανάληψη",
    what: "Ένα κομμάτι του track που επαναλαμβάνεται συνέχεια, μετρημένο σε beats. Ένα νέο loop έχει αρχικά 4 beats.",
    hear: "Το ίδιο κομμάτι ξανά και ξανά. Χρήσιμο για να κρατήσεις μια intro ή ένα break περισσότερο, όσο ετοιμάζεις το επόμενο track.",
    act: "Με τα κουμπιά loop του controller: άναμμα και σβήσιμο, μισό ή διπλό μήκος (από 1/8 έως 32 beats), ή αρχή και τέλος με το χέρι. Με το «Q» ανοιχτό, το loop ξεκινά πάνω σε beat. Ο τύπος μετάβασης «Έκρηξη» βάζει μόνος του ένα loop 4 beats.",
    see: ["quantize", "beat-bar"],
  },
  {
    id: "hot-cue",
    term: "Hot cue και προτεινόμενα cues",
    aka: "cue pads σημείο σημάδι προτάσεις",
    what: "Hot cue είναι ένα σημείο σημαδεμένο στο track, στο οποίο πηγαίνεις με ένα πάτημα. Κάθε deck έχει 8 pads. Τα προτεινόμενα cues είναι σημεία που το CrateMind βρίσκει από τη δομή του track: «Πρώτο μπάσο», «Break», «Πριν το drop» και «Τέλος μπάσου».",
    hear: "Η αναπαραγωγή πηγαίνει αμέσως εκεί. Με Quantize, το άλμα μένει στον ρυθμό του άλλου deck.",
    act: "Πάτα ένα άδειο pad για να βάλεις cue εκεί που παίζει τώρα. Για τις προτάσεις, άνοιξε στις Ρυθμίσεις › Decks το «Προτεινόμενα cues από τη δομή»: τα άδεια pads 5–8 τις δείχνουν με διακεκομμένο περίγραμμα, και τίποτα δεν αποθηκεύεται μέχρι να πατήσεις «Κράτα ως cue» στις ρυθμίσεις του pad. Τα cues μένουν στο CrateMind και δεν γράφονται ποτέ στο αρχείο ή στο djay.",
    see: ["phrase", "quantize"],
  },
  {
    id: "stretch",
    term: "Tempo stretch και η ένδειξη «Stretch»",
    aka: "time stretch τέμπο key lock keylock",
    what: "Η αλλαγή του tempo ενός track χωρίς να αλλάξει το key του. Με το key lock (το κουμπί «KEY» κάτω από το pitch fader του deck) η μελωδία μένει στο ίδιο key όσο αλλάζει η ταχύτητα. Χωρίς αυτό, πιο γρήγορα σημαίνει και πιο ψηλά.",
    hear: "Μικρές αλλαγές δεν ακούγονται. Όσο μεγαλώνει η αλλαγή, ο ήχος μπορεί να γίνει λίγο θολός ή «μεταλλικός».",
    act: "Στο «Χτίσιμο set», η ένδειξη «Stretch» σε μια μετάβαση λέει πόσο αλλάζει tempo το επόμενο track για να ταιριάξει· εμφανίζεται πάνω από 8 %. Το κόκκινο «Χωρίς ταίριασμα tempo» σημαίνει ότι τα tempo απέχουν πάνω από 16 %, οπότε κάθε track παίζει στο δικό του. Τότε βάλε ανάμεσα ένα track με ενδιάμεσο BPM.",
    see: ["bpm", "sync", "key"],
  },
  {
    id: "echo-out",
    term: "Echo out",
    aka: "ηχώ echo έξοδος με echo",
    what: "Ένας τρόπος να βγάλεις ένα track: το κόβεις και μένει μόνο η ηχώ του, που σβήνει σιγά σιγά πάνω στο επόμενο track.",
    hear: "Τα τελευταία beats επαναλαμβάνονται και λεπταίνουν, ενώ το νέο track έχει ήδη μπει.",
    act: "Στο deck: διάλεξε το εφέ «Echo Out» στη σειρά εφέ και πάτα «FX» λίγο πριν από το τέλος μιας φράσης. Στις μεταβάσεις ενός set: διάλεξε τον τύπο «Έξοδος με echo».",
    see: ["phrase", "filter"],
  },
  {
    id: "fingerprint",
    term: "Fingerprint",
    aka: "αποτύπωμα chromaprint διπλότυπα",
    what: "Ένα «αποτύπωμα» του ήχου: μια σύντομη περίληψη που μένει ίδια ακόμα κι αν το αρχείο έχει άλλο όνομα, άλλα tags ή άλλη μορφή (MP3, WAV).",
    hear: "Δεν το ακούς. Το βλέπεις στα Διπλότυπα, όπου βρίσκει την ίδια ηχογράφηση με άλλο όνομα αρχείου.",
    act: "Τρέξε «Fingerprint» στις Ρυθμίσεις › Συλλογή, «Σάρωση». Καλύπτει τα πρώτα 2 λεπτά κάθε track. Μετά, η προβολή «Διπλότυπα» των Αρχείων δείχνει τα ζευγάρια για να τα ελέγξεις· δεν σβήνει ποτέ τίποτα μόνη της.",
  },
  {
    id: "clean-names",
    term: "Καθαρά ονόματα",
    aka: "καθαρισμός ονομάτων ονόματα καλλιτέχνη τίτλου tags σίγουρα για ματιά για απόφαση χωρίς καλλιτέχνη δική σου διόρθωση άλλαξαν",
    what: "Το CrateMind διαβάζει τα tags κάθε αρχείου και φτιάχνει από αυτά ένα καθαρό όνομα καλλιτέχνη και τίτλου: χωρίς σκουπίδια όπως «FULL TRACK» ή το BPM στον τίτλο, με τον καλλιτέχνη στη σωστή θέση και την ίδια γραφή για τον ίδιο καλλιτέχνη σε όλη τη συλλογή. Τα αρχεία και τα tags τους δεν αλλάζουν ποτέ· αλλάζει μόνο ό,τι δείχνει η εφαρμογή.\nΜε τον διακόπτη ανοιχτό, και η λίστα «Καλλιτέχνες» ακολουθεί τα καθαρά ονόματα: ένας καλλιτέχνης ανά φάκελο, και όποιος αντιστοιχεί σε έναν παλιό κρατά την έρευνα και το είδος που επιβεβαίωσες.\nΈνα EP δύο καλλιτεχνών (φάκελος «A & B») μετρά και στους δύο, και όχι ως τρίτος καλλιτέχνης· αν είναι στην πραγματικότητα ένα σχήμα, το «Είναι ένας καλλιτέχνης» στο «Γιατί αυτό το όνομα» το ξαναενώνει.",
    hear: "Κάθε όνομα έχει μια κατάσταση.\n«Σίγουρα»: οι κανόνες συμφωνούν και δεν γράφεται τίποτα δίπλα του.\n«Για ματιά»: το όνομα στηρίζεται σε μία μόνο ένδειξη, ρίξε μια ματιά.\n«Για απόφαση»: τα στοιχεία διαφωνούν και χρειάζεται μια απάντησή σου.\n«Χωρίς καλλιτέχνη»: δεν βρέθηκε καλλιτέχνης και δείχνει «Άγνωστος καλλιτέχνης».\n«Δική σου διόρθωση»: το όνομα το έγραψες εσύ.",
    act: "Άνοιξε τον διακόπτη στις Ρυθμίσεις › Metadata, «Καθαρά ονόματα»· ανοίγει μόλις μια σάρωση έχει διαβάσει τα tags όλων των κομματιών, και κλειστός όλα είναι όπως πριν.\nΣτα Αρχεία, η αναζήτηση `names:look` δείχνει όσα θέλουν ματιά, η `names:open` όσα θέλουν απόφαση και η `names:new` όσα άλλαξαν από την τελευταία ματιά.\nΣτα «Στοιχεία αρχείου» ενός κομματιού, το «Γιατί αυτό το όνομα» λέει ποιος κανόνας το έφτιαξε.\nΤις απαντήσεις και τις διορθώσεις τις δίνεις στην προβολή «Καθαρισμός ονομάτων» των Αρχείων.",
  },
];

/** Every entry, the Maximizer's and the DJ profile's included. The page shows glossaryFor(MAXIMIZER_BUILT, profile). */
export const GLOSSARY_ALL: readonly GlossaryTerm[] = [...BASE_TERMS, ...TASTE_TERMS];

/** The entries for a build and a profile: without the Maximizer (every CI and release build), its entry, its
 *  «Δες επίσης» links and the «MAX» sentence are left out; in therapy, so are the DJ taste profile's entries
 *  (they cross-reference only each other). */
export function glossaryFor(maximizer: boolean, profile: LibraryProfile = "dj"): readonly GlossaryTerm[] {
  const all = profile === "therapy" ? GLOSSARY_ALL.filter(t => !t.djOnly) : GLOSSARY_ALL;
  if (maximizer) return all;
  return all.filter(t => t.id !== "maximizer").map(t => ({
    ...t,
    act: t.act.replace(MAX_SENTENCE, ""),
    see: t.see?.filter(id => id !== "maximizer"),
  }));
}

/** The terms whose name, other names or text contain every word of `query` (case- and accent-insensitive). */
export function filterGlossary(terms: readonly GlossaryTerm[], query: string): GlossaryTerm[] {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...terms];
  return terms.filter(t => {
    const text = normalizeSearch(`${t.term} ${t.aka ?? ""} ${t.what} ${t.hear} ${t.act}`);
    return words.every(w => text.includes(w));
  });
}

/** The link to a term's entry, for other pages. */
export const glossaryHref = (id: string) => `/glossary#${id}`;
