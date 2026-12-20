/**
 * «Ρώτα τη συλλογή»: a phrase in plain Greek or English («σκοτεινά γύρω στα 148 σε 8A που δεν έπαιξα τον τελευταίο
 * μήνα», "dark forest 150+ never played") read into the search language of services/search.py
 * (docs/SEARCH_SYNTAX.md). Pure rules, no model and no request: the words of the DJ profile (lib/tasteProfile.ts),
 * statuses, roles, voice, floor risk, sub-genres, keys in any notation lib/camelot.ts reads, BPM numbers and ranges,
 * recency, and artists by name from the list the search suggestions already hold. Every word it does not know stays
 * free text, so nothing typed is lost. The Library offers the result as the suggestions' first row («Κατάλαβα: …»);
 * it never runs by itself and never rewrites what is typed.
 */
import { camelotCode, neighbors, toCamelot, type Camelot } from "./camelot";
import { foldText, tokenizeQuery } from "./queryGrammar";
import { looseFold, quotable, type ArtistEntry, type Suggestion } from "./searchSuggest";

/** How many words a phrase needs before the row offers itself without a leading «?». */
export const ASK_MIN_WORDS = 3;

/** What the reader made of a phrase: the query, how many of its terms it understood, and the words kept as free text. */
export interface AskResult { query: string; understood: number; free: string[] }

// --- the words -------------------------------------------------------------------------------------------------------
// Patterns are written in plain spelling and folded at load (no accents, σ for ς, lower case). A word ending in "*" is
// a stem: «σκοτειν*» takes σκοτεινό, σκοτεινά, σκοτεινή, σκοτεινότητα.

type Level = "weak" | "base" | "strong";
/** A thing a phrase can say. `tokens` per level (a band word read more or less strongly), `neg` for «όχι»/"not". */
interface Concept {
  /** One clause per key: a later word of the same key replaces an earlier one, unless `join` merges them. */
  key: string;
  tokens: Partial<Record<Level, string[]>>;
  neg?: string[];
  /** How two values of one key combine: a comma list (`status:a,b`), an OR run, or the later replacing the earlier. */
  join?: "list" | "or";
  /** True for what a ready filter implies («πρωινά» → darkness, melody): an explicit word beats it, whatever the order. */
  implied?: boolean;
}

// Two band words of one axis are either one («ηρεμία ή ζέσταμα», «μοτίβα και υφή»): a track has one band.
const band = (field: string, weak: string, base: string, strong: string, neg?: string): Pick<Concept, "tokens" | "neg" | "join"> => ({
  tokens: { weak: [`${field}:${weak}`], base: [`${field}:${base}`], strong: [`${field}:${strong}`] },
  neg: [neg ?? `-${field}:${base}`],
  join: "or",
});
const bandWord = (key: string, tokens: string[], neg?: string[]): Concept => ({ key, tokens: { base: tokens }, neg, join: "or" });
const fixed = (key: string, tokens: string[], neg?: string[], extra: Partial<Concept> = {}): Concept =>
  ({ key, tokens: { base: tokens }, neg, ...extra });
const status = (value: string): Concept => ({ key: "status", tokens: { base: [`status:${value}`] }, join: "list" });
const role = (value: string): Concept => ({ key: "role", tokens: { base: [`role:${value}`] }, join: "or" });
const substyle = (value: string): Concept => ({ key: "substyle", tokens: { base: [`substyle:${value}`] }, join: "or" });

const DARK: Concept = { key: "darkness", ...band("darkness", "3-4", "5+", "7+") };
const BRIGHT = bandWord("darkness", ["darkness:0-2"], ["-darkness:0-2"]);
const DEEP_DARK = bandWord("darkness", ["darkness:9+"], ["-darkness:9+"]);
const ENERGETIC: Concept = { key: "energy", ...band("energy", "5-6", "7+", "9+") };
const MELODIC: Concept = { key: "melody", tokens: { weak: ["melody:4-6"], base: ["melody:7+"], strong: ["melody:7+"] }, neg: ["melody:0-3"], join: "or" };
const TEXTURE = bandWord("melody", ["melody:0-3"], ["-melody:0-3"]);
// A role: «ανοίγματα ή κορύφωση» is one OR run; negated, «όχι για κορύφωση» is `-energy:9+ -role:peak`.
const PEAK: Concept = { key: "role", tokens: { base: ["energy:9+", "role:peak"] }, join: "or" };

/** Word patterns, longest first at each place: a phrase of three words is tried before its first word alone. */
const LEXICON: [string, Concept][] = [
  // the energy bands and their everyday words
  ["ηρεμ*|calm*|ambient", bandWord("energy", ["energy:0-2"])],
  ["χαλαρ*|chill*|relax*|low energy|χαμηλη ενεργεια|χαμηλης ενεργειας", bandWord("energy", ["energy:0-4"])],
  ["ζεσταμα*|warm up|warmup", bandWord("energy", ["energy:3-4"])],
  ["ροη|ροης|flow|flowing|medium energy|mid energy|μετρια ενεργεια|μεσαια ενεργεια", bandWord("energy", ["energy:5-6"])],
  ["ωθηση|ωθησης|ωθητικ*|push*|driving", bandWord("energy", ["energy:7-8"])],
  ["αιχμη|αιχμης|max energy|peak energy", bandWord("energy", ["energy:9+"])],
  ["ενεργητικ*|energetic|banging|δυνατ*|σκληρ*|hard|επιθετικ*|aggressive|high energy|υψηλη ενεργεια|υψηλης ενεργειας|πολλη ενεργεια", ENERGETIC],
  // «ενέργεια» alone says nothing; «χωρίς ενέργεια», «δεν έχει ενέργεια», "no energy" say there is none yet
  ["ενεργει*|energy", { key: "energy", tokens: { weak: ["energy:0-4"], strong: ["energy:7+"] }, neg: ["no_energy"], join: "or" }],
  // darkness
  ["βαθυ σκοταδι|βαθια σκοτεινα|κατασκοτειν*|pitch black|pitch dark|darkest|deep dark|βαθια νυχτα|late night|deep night", DEEP_DARK],
  ["σκοτειν*|σκοταδ*|dark|darker|skotein*|skotin*", DARK],
  ["φωτειν*|bright*|χαρουμεν*|happy|uplifting|ευφορικ*|euphoric|ηλιολουστ*|sunny", BRIGHT],
  // melody
  ["μελωδ*|melod*|melwd*", MELODIC],
  ["μοτιβ*|riff*", bandWord("melody", ["melody:4-6"])],
  ["υφη|υφης|υφες|texture*|textural|ατονικ*|atonal", TEXTURE],
  // the ready filters' times of day
  // Negated, a morning track is one that is not both bright and melodic: `-darkness:0-2 OR -melody:7+`.
  ["πρωιν*|morning|prwin*|proin*", { key: "morning", tokens: { base: ["darkness:0-2", "melody:7+"] }, neg: ["-darkness:0-2", "OR", "-melody:7+"], implied: true }],
  ["νυχτεριν*|βραδιν*|night|nighttime|νυχτα", { key: "darkness", tokens: { base: ["darkness:5-8"] }, implied: true }],
  // sub-genres (substyle: matches a part, so full-on also finds the morning and night full-on)
  ["morning full on|morning fullon|πρωιν* full on|πρωιν* fullon|πρωιν* φουλ ον", substyle("morning-full-on")],
  ["night full on|night fullon|νυχτεριν* full on|νυχτεριν* fullon|νυχτεριν* φουλ ον", substyle("night-full-on")],
  ["full on|fullon|φουλ ον|φουλον", substyle("full-on")],
  ["dark psy|darkpsy*|dark psytrance|darkpsytrance|ντακ ψαι|νταρκ ψαι", substyle("darkpsy")],
  ["prog psy|progpsy|progressive psy*|progressive|prog|προοδευτικ*|προγκ*|progressive trance", substyle("prog-psy")],
  ["hi tech|hitech|high tech|χαι τεκ|χαιτεκ", substyle("hi-tech")],
  ["psy core|psycore", substyle("psycore")],
  ["goa trance|goa|γκοα", substyle("goa")],
  ["twilight|λυκοφως|τουαιλαιτ", substyle("twilight")],
  ["forest|δασος|δασους|δασικ*|φορεστ", substyle("forest")],
  ["zenonesque|zenon*|ζενον*", substyle("zenonesque")],
  ["psytrance|psy trance|ψαιτρανς|ψυχεδελικ*", substyle("psytrance")],
  // statuses
  ["εγκεκριμεν*|εγκριμεν*|approved|egkekrimen*|egekrimen*", status("approved")],
  ["banger*|weapon*|οπλα|οπλο", status("weapon")],
  // «δοκιμασμένο» is how the app describes a banger (tasteProfile.ts STATUS_MEANING), not «υπό δοκιμή»
  ["δοκιμασμεν*", status("weapon")],
  ["υπο δοκιμη|δοκιμη|δοκιμης|δοκιμαστικ*|testing|to test", status("testing")],
  ["αποσυρμεν*|παροπλισμεν*|retired", status("retired")],
  ["αποφυγ*|αποφευγ*|avoid*", status("avoid")],
  // roles
  ["για κορυφωση|κορυφωσ*|peak time|peaktime|peak", PEAK],
  ["ανοιγμα*|εναρξ*|opener*|opening|warm up set", role("opener")],
  ["γεφυρ*|bridge*", role("bridge")],
  ["ανασα|ανασες|ανασας|breather*|reset", role("reset")],
  ["κλεισιμ*|closer*|closing", role("closer")],
  // voice (a negated filter keeps the tracks you never rated: «χωρίς φωνητικά» is everything but a sung voice)
  // One voice per track: «φωνητικά ή ομιλία» is an OR run, «χωρίς φωνητικά και ομιλία» leaves both out.
  ["φωνητικ*|φωνη|φωνες|vocal*|vox|τραγουδιστ*|fwnitik*|fonitik*", { key: "vocal", tokens: { base: ["vocal:vocal"] }, join: "or" }],
  ["ομιλι*|samples|sample|spoken|speech|διαλογ*", { key: "vocal", tokens: { base: ["vocal:samples"] }, join: "or" }],
  ["instrumental*|ορχηστρικ*|οργανικ*", fixed("instrumental", ["-vocal:vocal"])],
  // «Ρίσκο για το floor»
  ["ρισκ*|ριψοκινδυν*|risky|risk|weird*|περιεργ*", fixed("risky", ["risky"], ["-risky"])],
  ["ασφαλ*|safe", fixed("risky", ["-risky"], ["risky"])],
  // what still waits for you
  // The search has no «has a profile» token (`-untagged` is free text there): negated, it says nothing.
  ["χωρις χαρακτηρισμο|χωρις βαθμολογια|αβαθμολογητ*|unrated|untagged|not rated", fixed("untagged", ["untagged"], [])],
  ["χρειαζονται downbeat|χρειαζεται downbeat|needs downbeat|need downbeat", fixed("needs_downbeat", ["needs_downbeat"], ["-needs_downbeat"])],
  // «χωρίς downbeat» is a track that needs one
  ["downbeat", fixed("needs_downbeat", ["needs_downbeat"], ["needs_downbeat"])],
  // A file that is gone; before something the reader knows («missing energy», «λείπει η φωνή») it reads as «χωρίς».
  ["λειπ*|missing", fixed("missing", ["missing"], ["-missing"])],
  // played, not played: «άπαιχτα» here; «ποτέ» / "never" turn the next term around, the verbs are read with their period
  ["απαιχτ*|unplayed", fixed("played", ["never_played"], ["plays:1+"])],
  ["προσφατ*|recent*|lately", fixed("played", ["played_recently:30"], ["not_recent:30"])],
  ["ξεχασμεν*|forgotten", fixed("played", ["not_recent:90"], ["played_recently:90"])],
];

/** Words that mean nothing to the search: dropped, and they never break a «δεν … ενέργεια» apart. */
const STOP = new Set(`
  ο η το οι τα του της των τον την τη τις ενα ενας μια μιας ενος και η που οπου ποια ποιο ποιος απο με σε
  στα στο στη στην στις στον στους στων για προς ως σαν οτι ο τι τι κατι καποια καποιο ολα ολο ολη ολοι εχει εχουν
  εχω εχεις ειναι ηταν θελω θελεις δωσε δωσ φερε βρες βρεσ δειξε δειξ μου μας σου κομματια κομματι κομματιων κομματακια
  tracks track songs song tunes tune music μουσικη ψαι psy trance τρανς set σετ σετακι αυτα αυτο εκεινα στυλ ειδος
  the a an and or of for with in on at to me my i we you show find give get list some any all that which who what
  is are was were be have has had it its this these those from by like kind sort style stuff something everything
  anything please between μεταξυ αναμεσα πιο αλλα ομως but bpm up need needs ago than ever
  ή κ
`.trim().split(/\s+/).map(foldText));

/** The words services/search.py reads as a filter on their own (`_BARE_TOKENS`, the statuses, `_LOCAL_TOKENS`): a
 *  leftover word equal to one is written in quotes, so it stays text. tests/askLibrary.test.ts reads search.py. */
export const SEARCH_WORDS = new Set([
  "untagged", "weapons", "approved", "missing", "never_played", "no_energy", "dramatic", "dramatic_transition_candidate",
  "can_cut_into", "can_cut_out_of", "risky", "needs_downbeat",
  "unknown", "testing", "weapon", "retired", "avoid",
  "remote_only", "local_playable", "missing_file", "soundcloud_like", "spotify_like", "youtube_like",
]);

/** «δεν», «όχι», «χωρίς», «ποτέ», "not", "no", "without", "never": the next thing it reads is turned around. */
const NEGATORS = new Set(["δεν", "δε", "οχι", "μη", "μην", "χωρις", "χωρισ", "not", "no", "without", "non", "dont", "doesnt", "havent", "hasnt", "isnt", "arent", "nothing", "xwris", "xoris", "den", "ποτε", "never", "pote"].map(foldText));
/** «ή» / "or" carries a «όχι» on to the next term («όχι forest ή darkpsy» leaves both out), and between two terms of
 *  different kinds it is a real OR («σκοτεινά ή μελωδικά»); «και» / "and" carries a «όχι» only to a term of the same
 *  kind («χωρίς φωνητικά και ομιλία», but «όχι σκοτεινά και μελωδικά» keeps «μελωδικά»). Both carry a key mark
 *  («σε Am και Em»). «ή» counts only with its accent: folded, it is the article «η», which reads like «και». */
const CONJ_OR = new Set(["or", "ουτε", "nor"].map(foldText));
const CONJ_AND = new Set(["και", "κι", "and"].map(foldText));
const STRONG = new Set(["πολυ", "πολλη", "πολλα", "πολυς", "παρα", "τρομερα", "πραγματικα", "very", "really", "super", "extra", "too", "so", "most"].map(foldText));
const WEAK = new Set(["λιγο", "λιγη", "λιγα", "λιγακι", "καπως", "ελαφρως", "ελαφρια", "ελαφρα", "slightly", "bit", "somewhat", "mildly", "little", "kinda", "sorta"].map(foldText));
const ABOUT = new Set(["γυρω", "περιπου", "κοντα", "around", "about", "approx", "approximately", "roughly", "circa", "~"].map(foldText));
const ABOVE = new Set(["πανω", "πανωαπο", "over", "above", "faster", "more", "beyond", "min", "minimum", "ταχυτερα"].map(foldText));
const BELOW = new Set(["κατω", "under", "below", "slower", "less", "max", "maximum", "εως", "εωσ", "μεχρι", "upto"].map(foldText));
/** «πιο αργά από 140», «γρηγορότερα από 150»: a comparative by its stem, read only when a tempo follows. */
const SLOWER = ["αργ*", "slow*"];
const FASTER = ["γρηγορ*", "ταχυτερ*", "fast*", "quick*"];
const RANGE_JOIN = new Set(["-", "εως", "εωσ", "ως", "ωσ", "μεχρι", "με", "to", "and", "until", "till", "through", "κι", "και"].map(foldText));
const COMPAT = ["συμβατ*", "ταιριαζ*", "compatible", "matching", "mixes", "harmonic*", "αρμονικ*", "δενουν", "δενει"];
const KEY_MARK = new Set(["σε", "στο", "στα", "in"].map(foldText));
const KEY_WORD = new Set(["key", "keys", "κλειδι", "κλειδια", "τονικοτητα", "τονικοτητες", "κλιμακα", "scale"].map(foldText));
const MINOR = new Set(["minor", "min", "ελασσονα", "ελασσον", "μινορε", "moll"].map(foldText));
const MAJOR = new Set(["major", "maj", "μειζονα", "μειζον", "ματζορε", "dur"].map(foldText));

/** The verbs of playing: «έπαιξα», «παίχτηκε», «παιγμένα», "played". Read with «δεν» before and a period after. */
const PLAY = ["επαιξ*", "παιξ*", "παιχτ*", "παιγμεν*", "παιζ*", "played", "spun", "epaik*", "paixt*", "paik*"];
/** «παίξε μου σκοτεινά», «θέλω να παίξω»: asking to play, not a play record. Dropped like a stop word. */
const PLAY_ASK = new Set(["παιξε", "παιξτε", "παιξω", "παιξουμε", "παιζε", "παιζω", "παιζουμε", "play"].map(foldText));
const UNIT_DAYS: [string, number][] = [
  ["μερ*", 1], ["ημερ*", 1], ["day*", 1], ["μερα", 1],
  ["εβδομαδ*", 7], ["βδομαδ*", 7], ["week*", 7],
  ["μηνα", 30], ["μηνες", 30], ["μηνων", 30], ["μηνο", 30], ["μηνας", 30], ["month*", 30], ["mina", 30], ["mhna", 30],
  ["εξαμην*", 180], ["χρον*", 365], ["year*", 365],
];
const NUMBER_WORDS: Record<string, number> = Object.fromEntries(([
  ["ενα", 1], ["μια", 1], ["ενας", 1], ["εναν", 1], ["one", 1], ["a", 1], ["δυο", 2], ["two", 2], ["τρεις", 3], ["τρια", 3], ["three", 3],
  ["τεσσερις", 4], ["τεσσερα", 4], ["four", 4], ["πεντε", 5], ["five", 5], ["εξι", 6], ["six", 6], ["εφτα", 7], ["επτα", 7],
  ["seven", 7], ["οκτω", 8], ["οχτω", 8], ["eight", 8], ["εννια", 9], ["nine", 9], ["δεκα", 10], ["ten", 10],
] as [string, number][]).map(([word, n]) => [foldText(word), n]));
/** Words a period may hold between the verb and its unit: «τον τελευταίο μήνα», "in the last two weeks". */
const PERIOD_FILLER = new Set(["τον", "την", "τις", "το", "τα", "τους", "στον", "στην", "στις", "στο", "στα", "μεσα", "εδω", "αυτο", "αυτον",
  "αυτη", "αυτην", "αυτες", "και", "τελευταιο", "τελευταια", "τελευταιες", "τελευταιους", "τελευταιων", "τελευταιος", "περασμενο", "περασμενη",
  "the", "in", "for", "past", "last", "this", "over", "within", "during", "πια", "ακομα", "εχω", "εχει", "εχουν", "εχεις", "για", "σε"].map(foldText));

const pattern = (text: string): string[][] => text.split("|").map(p => p.trim().split(/\s+/).map(w => (w.endsWith("*") ? `${foldText(w.slice(0, -1))}*` : foldText(w))));
const wordIs = (word: string, pat: string) => (pat.endsWith("*") ? word.startsWith(pat.slice(0, -1)) : word === pat);
const LEX: { words: string[]; concept: Concept }[] = LEXICON
  .flatMap(([text, concept]) => pattern(text).map(words => ({ words, concept })))
  // Longest first; among equals, the lexicon's order.
  .map((entry, order) => ({ ...entry, order }))
  .sort((a, b) => b.words.length - a.words.length || a.order - b.order);
const PLAY_P = PLAY.map(w => pattern(w)[0][0]);
const SLOWER_P = SLOWER.map(w => pattern(w)[0][0]);
const FASTER_P = FASTER.map(w => pattern(w)[0][0]);
const COMPAT_P = COMPAT.map(w => pattern(w)[0][0]);
const UNIT_P = UNIT_DAYS.map(([w, days]) => [pattern(w)[0][0], days] as const);
const isAny = (word: string, pats: readonly string[]) => pats.some(p => wordIs(word, p));
const unitDays = (word: string) => UNIT_P.find(([p]) => wordIs(word, p))?.[1] ?? null;

// --- the words of a phrase -------------------------------------------------------------------------------------------

interface Word { raw: string; w: string }

const SPLIT = /[\s,;!?()«»"“”[\]{}|/·]+/u;
// ♯ and ♭ stay: «F♯», «B♭ minor» are keys.
const EDGE = /^[^\p{L}\p{N}~#♯♭+-]+|[^\p{L}\p{N}#♯♭+-]+$/gu;
const NUMERIC_DASH = /^~?\d+(?:\.\d+)?-(?:\d+(?:\.\d+)?)?$/;

/** The phrase's words: split on spaces and punctuation, «full-on» into two, «145-147» and «150+» kept whole, and a
 *  lone «-», «+» or «~» kept as a word («145 - 147», «150 +», «~ 148»). */
export function phraseWords(phrase: string): Word[] {
  const out: Word[] = [];
  for (const piece of phrase.normalize("NFC").replace(/[–—−]/g, "-").split(SPLIT)) {
    if (/^[~+-]$/.test(piece)) { out.push({ raw: piece, w: piece }); continue; }
    const raw = piece.replace(EDGE, "");
    if (!raw) continue;
    const parts = NUMERIC_DASH.test(raw) || /^\d/.test(raw) ? [raw] : raw.split("-").filter(Boolean);
    for (const part of parts) {
      const w = foldText(part).replace(/['’`]/g, "");
      if (w) out.push({ raw: part, w });
    }
  }
  return out;
}

// --- reading ---------------------------------------------------------------------------------------------------------

/** How a clause's parts are written: a comma list, an OR run, or side by side (AND). */
type Join = "list" | "or" | "and";
/** `orPrev`: joined to the clause before it by an OR («σκοτεινά ή μελωδικά»), not side by side. */
interface Clause { key: string; parts: string[]; join?: Join; implied: boolean; neg: boolean; artist?: boolean; orPrev?: boolean }

const BPM_MIN = 60;
const BPM_MAX = 220;
/** A number on its own, with no «bpm», «γύρω», comparative or range beside it, is a tempo only in this window: "top 100
 *  dark tracks" is a count. */
const BARE_BPM_MIN = 120;
const BARE_BPM_MAX = 200;
const bpmNumber = (w: string): number | null => {
  const m = w.replace(/bpm$/, "").match(/^~?(\d{2,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= BPM_MIN && n <= BPM_MAX ? n : null;
};
const whole = (n: number) => String(n);

/** A key as a Camelot code: «8A», «8α» (Greek alpha), «Am», «F#m», «1m»; plain notes only after `marked`. */
function readKey(words: Word[], i: number, mark: number): { code: Camelot; used: number } | null {
  const w = words[i].w;
  const camelot = w.match(/^(1[0-2]|[1-9])([abαβ])$/);
  if (camelot) return { code: { n: Number(camelot[1]), side: camelot[2] === "a" || camelot[2] === "α" ? "A" : "B" }, used: 1 };
  const next = words[i + 1]?.w;
  const note = w.match(/^([a-g])(#|♯|b|♭)?$/);
  // With no «σε» / "key" before it, only a capital note and the whole word: "a major drop", "a min of 145" are no keys.
  const unmarked = mark === 0 && (words[i].raw[0] !== words[i].raw[0].toUpperCase() || next === "min" || next === "maj");
  if (note && next && (MINOR.has(next) || MAJOR.has(next)) && !unmarked) {
    const code = toCamelot(`${note[1]}${note[2] ?? ""}${MINOR.has(next) ? "m" : ""}`);
    return code ? { code, used: 2 } : null;
  }
  const written = /^[a-g](#|♯|b|♭)?(m|min|maj)$/.test(w) || /^[a-g](#|♯)$/.test(w) || /^(1[0-2]|[1-9])[md]$/.test(w);
  if (written && (mark >= 1 || /#|♯|min$|maj$/.test(w))) {
    const code = toCamelot(words[i].raw);
    return code ? { code, used: 1 } : null;
  }
  if (mark >= 2 && note) {
    const code = toCamelot(words[i].raw.toUpperCase());
    return code ? { code, used: 1 } : null;
  }
  return null;
}

/** The longest lexicon entry that starts at `i`. */
function lexAt(words: Word[], i: number): { concept: Concept; used: number; stem: boolean } | null {
  for (const entry of LEX) {
    if (i + entry.words.length > words.length) continue;
    if (entry.words.every((p, k) => wordIs(words[i + k].w, p))) {
      return { concept: entry.concept, used: entry.words.length, stem: entry.words.some((p, k) => p.endsWith("*") && words[i + k].w !== p.slice(0, -1)) };
    }
  }
  return null;
}

/** The period after a play verb: «τον τελευταίο μήνα» → 30, «ποτέ» → "never", nothing → null. */
function readPeriod(words: Word[], from: number): { days: number | "never" | null; used: number } {
  let i = from;
  let count: number | null = null;
  while (i < words.length && i - from < 7) {
    const w = words[i].w;
    // "played never" is never; «έπαιξα ποτέ», "played ever" is ever, and «δεν έπαιξα ποτέ» never by its «δεν».
    if (w === "never") return { days: "never", used: i - from + 1 };
    if (w === "ποτε" || w === "ever" || w === "pote") return { days: null, used: i - from + 1 };
    if (count === null && (w.startsWith("προσφατ") || w.startsWith("recent") || w === "lately")) return { days: 30, used: i - from + 1 };
    const days = unitDays(w);
    // "two months ago" reads as "in the last two months"
    if (days !== null) return { days: days * (count ?? 1), used: i - from + 1 + (words[i + 1]?.w === "ago" ? 1 : 0) };
    const n = /^\d{1,3}$/.test(w) ? Number(w) : NUMBER_WORDS[w];
    if (n !== undefined && count === null && n > 0) { count = n; i++; continue; }
    if (!PERIOD_FILLER.has(w)) break;
    i++;
  }
  return { days: null, used: 0 };
}

/** Artists by their whole name, from the suggestions' list, folded like it; built once per list. */
const artistMemo = new WeakMap<readonly ArtistEntry[], Map<string, string>>();
function artistIndex(artists: readonly ArtistEntry[] | null | undefined): Map<string, string> | null {
  if (!artists?.length) return null;
  let index = artistMemo.get(artists);
  if (!index) {
    index = new Map();
    // The list is in its route's order (most tracks first): the first spelling of a name wins.
    for (const entry of artists) if (entry.loose.length >= 3 && !index.has(entry.loose)) index.set(entry.loose, entry.name);
    artistMemo.set(artists, index);
  }
  return index;
}

const MAX_ARTIST_WORDS = 5;

/**
 * The phrase read into the search language, or null when it understood nothing (a row would only repeat the words).
 * Unknown words stay free text in their own spelling; «χωρίς X» of an unknown word excludes it (`-X`).
 */
export function translatePhrase(phrase: string, artists?: readonly ArtistEntry[] | null): AskResult | null {
  const words = phraseWords(phrase);
  if (!words.length) return null;
  const index = artistIndex(artists);
  const clauses: Clause[] = [];
  const free: string[] = [];
  /** The clause the current term wrote to, for a «ή» after it; and the clause count an OR waits for (see CONJ_OR). */
  let touched = -1;
  let orNext = null as number | null;
  const push = (clause: Clause) => {
    touched = clauses.length;
    clauses.push({ ...clause, orPrev: orNext === clauses.length });
  };
  const add = (key: string, parts: string[], options: { join?: Join; implied?: boolean; neg?: boolean; artist?: boolean } = {}) => {
    const implied = options.implied ?? false;
    const neg = options.neg ?? false;
    const id = `${key}${neg ? "!" : ""}`;
    const at = clauses.findIndex(c => `${c.key}${c.neg ? "!" : ""}` === id);
    if (at >= 0) {
      const old = clauses[at];
      touched = at;
      if (options.join && old.join === options.join) {
        for (const part of parts) if (!old.parts.includes(part)) old.parts.push(part);
        return;
      }
      if (!old.implied && implied) return;
      // Copied: `parts` may be the lexicon's own array, which a later merge must never grow.
      clauses[at] = { key, parts: [...parts], join: options.join, implied, neg, artist: options.artist, orPrev: old.orPrev };
      return;
    }
    push({ key, parts: [...parts], join: options.join, implied, neg, artist: options.artist });
  };
  /** A term turned around: its own `neg` tokens, kept beside every other «όχι» of its kind (AND). */
  const addNegated = (key: string, tokens: string[]) => add(key, tokens, { join: "and", neg: true });

  let negate = false;
  let level: Level = "base";
  let near: "about" | "above" | "below" | null = null;
  let compat = false;
  /** 1 after «σε» / "in" (a written key such as «Am» counts), 2 after «κλειδί» / "key" (a bare note counts too). */
  let keyMark = 0;
  /** The last term's state, for a «ή» / «και» after it; and the kind a «και» carries a «όχι» on to. */
  // `as`: both are set inside reset(), which the loop's narrowing cannot see.
  let last = null as { negate: boolean; keyMark: number; compat: boolean; key: string; clause: number } | null;
  let carryNeg = null as string | null;
  /** An OR the reader cannot write («σκοτεινά ή πρωινά»: a ready filter of two fields): no reading beats a wrong one. */
  let unwritable = false;
  const reset = (key: string) => {
    last = { negate, keyMark, compat, key, clause: touched };
    negate = false; level = "base"; near = null; compat = false; keyMark = 0; carryNeg = null; touched = -1; orNext = null;
  };
  /** A «και» carries a «όχι» only on to a term of the kind before it. */
  const takeCarry = (key: string) => { if (!negate && carryNeg === key) negate = true; };

  let i = 0;
  while (i < words.length) {
    const { w } = words[i];

    // Artists of two words or more first: «Ace Ventura» is a name before it is «ace» and «ventura». «X-Dream» was
    // split at its dash, so the words are also tried joined.
    if (index) {
      let found: { name: string; used: number } | null = null;
      for (let n = Math.min(MAX_ARTIST_WORDS, words.length - i); n >= 2 && !found; n--) {
        const raws = words.slice(i, i + n).map(x => x.raw);
        const name = index.get(looseFold(raws.join(" "))) ?? index.get(looseFold(raws.join("")));
        if (name) found = { name, used: n };
      }
      if (found) { emitArtist(found.name); i += found.used; continue; }
    }

    // A play verb with its «δεν» / «ποτέ» before and its period after.
    if (isAny(w, PLAY_P) && !PLAY_ASK.has(w) && !lexAt(words, i)) {
      const period = readPeriod(words, i + 1);
      const days = period.days;
      const token = negate
        ? (days === null || days === "never" ? "never_played" : `not_recent:${days}`)
        : (days === "never" ? "never_played" : days === null ? "plays:1+" : `played_recently:${days}`);
      // «πρόσφατα παιγμένα»: a bare verb adds nothing to a period already read.
      if (!(token === "plays:1+" && clauses.some(c => c.key === "played"))) add("played", [token]);
      i += 1 + period.used;
      // The verb took the «never»: an «or» after it carries nothing on («never played or risky»).
      negate = false;
      reset("played");
      continue;
    }

    const bpm = readBpm(words, i);
    if (bpm) {
      takeCarry("bpm");
      add("bpm", [`${negate ? "-" : ""}bpm:${withBound(bpm.spec)}`], { neg: negate });
      i += bpm.used;
      reset("bpm");
      continue;
    }

    const key = readKey(words, i, compat ? 1 : keyMark);
    if (key) {
      takeCarry("key");
      const codes = [key.code, ...(compat ? neighbors(key.code) : [])].map(c => `key:${camelotCode(c)}`);
      add("key", codes, { join: "list", neg: negate });
      i += key.used;
      reset("key");
      continue;
    }

    const lex = lexAt(words, i);
    // A word the lexicon takes only by its stem is an artist's whole name first («WeirdBass» is not «weird»).
    const named = lex?.used === 1 && lex.stem && index ? index.get(looseFold(words[i].raw)) : undefined;
    if (named) { emitArtist(named); i++; continue; }
    if (lex) {
      const { concept } = lex;
      // «missing energy», «λείπει η φωνή»: «λείπει» before a term the reader knows is a «χωρίς».
      if (concept.key === "missing" && !negate) {
        let j = i + lex.used;
        while (j < words.length && STOP.has(words[j].w)) j++;
        if (j < words.length && lexAt(words, j)) { negate = true; i += lex.used; continue; }
      }
      takeCarry(concept.key);
      const base = concept.tokens.base;
      if (!negate) {
        const tokens = concept.tokens[level] ?? base;
        if (tokens?.length) addConcept(concept, tokens);
      } else {
        // «όχι πολύ σκοτεινά» is not very dark (`-darkness:7+`), never not dark at all.
        const graded = level !== "base" ? concept.tokens[level] : undefined;
        if (graded?.length) addNegated(concept.key, graded.map(flip));
        else if (concept.neg) { if (concept.neg.length) addNegated(concept.key, concept.neg); }
        else if (concept.join && base) add(concept.key, base, { join: concept.join, neg: true });
        else if (base?.length) addNegated(concept.key, base.map(flip));
      }
      i += lex.used;
      reset(concept.key);
      continue;
    }

    if (w === "-" || w === "+") { i++; continue; }
    if (NEGATORS.has(w)) { negate = true; i++; continue; }
    if (last && (CONJ_OR.has(w) || words[i].raw.toLowerCase() === "ή")) {
      negate = last.negate; keyMark = last.keyMark; compat = last.compat;
      // Between two terms that are not turned around, an OR: written only when the last term's clause is the last one.
      if (!last.negate && last.clause >= 0 && last.clause === clauses.length - 1) orNext = clauses.length;
      i++;
      continue;
    }
    // A bare «η» is the article unless the next term is of the last one's kind («όχι forest η darkpsy»).
    if (last && w === "η") {
      carryNeg = last.negate ? last.key : null;
      if (last.key === "key") { keyMark = last.keyMark; compat = last.compat; }
      i++;
      continue;
    }
    if (last && CONJ_AND.has(w)) { keyMark = last.keyMark; compat = last.compat; carryNeg = last.negate ? last.key : null; i++; continue; }
    if (STRONG.has(w)) { level = "strong"; i++; continue; }
    if (WEAK.has(w)) { level = "weak"; i++; continue; }
    if (ABOUT.has(w)) { near = "about"; i++; continue; }
    if (ABOVE.has(w)) { near = "above"; i++; continue; }
    if (BELOW.has(w)) { near = "below"; i++; continue; }
    if ((isAny(w, SLOWER_P) || isAny(w, FASTER_P)) && tempoAhead(i + 1)) { near = isAny(w, SLOWER_P) ? "below" : "above"; i++; continue; }
    if (w === "up" && words[i + 1]?.w === "to") { near = "below"; i += 2; continue; }
    if (isAny(w, COMPAT_P)) { compat = true; i++; continue; }
    if (KEY_WORD.has(w)) { keyMark = 2; i++; continue; }
    if (KEY_MARK.has(w)) { keyMark = Math.max(keyMark, 1); i++; continue; }
    if (STOP.has(w) || PLAY_ASK.has(w)) { i++; continue; }

    // A single-word artist, only where the word would otherwise be free text.
    const single = index && w.length >= 3 && !/^\d+$/.test(w) ? index.get(looseFold(words[i].raw)) : undefined;
    if (single) { emitArtist(single); i++; continue; }

    // Free text. A word the search would read as syntax («+OR», "unknown", "dramatic") is written in quotes, which
    // the search always takes as text; a stop word behind a stray sign («+OR») is dropped.
    const bare = w.replace(/^[-+~]+/, "");
    const text = STOP.has(bare) ? null : quotable(words[i].raw.replace(/:/g, "").replace(/^[-+~]+/, ""));
    if (text) {
      takeCarry("free");
      free.push(text);
      const literal = /\s/.test(text) || text === "OR" || SEARCH_WORDS.has(text.toLowerCase());
      push({ key: `free:${clauses.length}`, parts: [`${negate ? "-" : ""}${literal ? `"${text}"` : text}`], implied: false, neg: negate });
    }
    i++;
    reset("free");
  }

  function addConcept(concept: Concept, tokens: string[]) {
    if (concept.join) add(concept.key, tokens, { join: concept.join });
    // A ready filter's implied terms («πρωινά») go in field by field, so an explicit «σκοτεινά» replaces only its own.
    else if (concept.implied) {
      if (orNext !== null) unwritable = true;
      for (const token of tokens) add(fieldOf(token), [token], { implied: true });
    }
    else add(concept.key, tokens);
  }

  function emitArtist(name: string) {
    takeCarry("artist");
    const quoted = quotable(name);
    if (quoted) add("artist", [`artist:"${quoted}"`], { join: "or", artist: true, neg: negate });
    reset("artist");
  }

  /** A tempo within two words after `from` («από 140», "than 150"). */
  function tempoAhead(from: number): boolean {
    for (let j = from; j < Math.min(words.length, from + 3); j++) {
      if (bpmNumber(words[j].w.replace(/[+-]$/, "")) !== null) return true;
      if (!STOP.has(words[j].w)) return false;
    }
    return false;
  }

  /** «πάνω από 145 και κάτω από 150», "above 145 below 150": a second bound beside the first makes one window. */
  function withBound(spec: string): string {
    const old = clauses.find(c => c.key === "bpm" && c.neg === negate)?.parts[0].replace(/^-?bpm:/, "");
    const bound = (s?: string) => (s && /^\d+(\.\d+)?[+-]$/.test(s) ? { n: Number(s.slice(0, -1)), side: s.slice(-1) } : null);
    const [a, b] = [bound(old), bound(spec)];
    if (!a || !b || a.side === b.side) return spec;
    const [lo, hi] = a.side === "+" ? [a.n, b.n] : [b.n, a.n];
    return lo <= hi ? `${whole(lo)}-${whole(hi)}` : spec;
  }

  function readBpm(list: Word[], at: number): { spec: string; used: number } | null {
    const w = list[at].w.replace(/bpm$/, "");
    const tail = (used: number) => (list[at + used]?.w === "bpm" ? used + 1 : used);
    const range = w.match(/^~?(\d{2,3}(?:\.\d+)?)-(\d{2,3}(?:\.\d+)?)$/);
    if (range) {
      const [lo, hi] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
      if (lo >= BPM_MIN && hi <= BPM_MAX) return { spec: `${whole(lo)}-${whole(hi)}`, used: tail(1) };
      return null;
    }
    const plus = w.match(/^(\d{2,3}(?:\.\d+)?)\+$/);
    if (plus && bpmNumber(plus[1]) !== null) return { spec: `${plus[1]}+`, used: tail(1) };
    const minus = w.match(/^(\d{2,3}(?:\.\d+)?)-$/);
    if (minus && bpmNumber(minus[1]) !== null) return { spec: `${minus[1]}-`, used: tail(1) };
    const n = bpmNumber(w);
    if (n === null) return null;
    const about = near === "about" || list[at].w.startsWith("~");
    let used = tail(1);
    // «145 έως 147», «145 με 147», "145 to 147", «145 - 147», "145 bpm to 150 bpm"
    const join = list[at + used]?.w;
    const second = list[at + used + 1] ? bpmNumber(list[at + used + 1].w) : null;
    if (join && RANGE_JOIN.has(join) && second !== null) {
      const [lo, hi] = [n, second].sort((a, b) => a - b);
      return { spec: `${whole(lo)}-${whole(hi)}`, used: tail(used + 2) };
    }
    // «150 και πάνω», "150 and up", «150 και κάτω», «150 +»
    const after = list.slice(at + used, at + used + 2).map(x => x.w);
    // …but «145 και κάτω από 150», "145 and under 150" is a second bound, read on its own.
    const then = list[at + used + 2]?.w;
    const bounded = then !== undefined && (then === "απο" || then === "than" || bpmNumber(then.replace(/[+-]$/, "")) !== null);
    if ((after[0] === "και" || after[0] === "and") && after[1] && !bounded) {
      if (["πανω", "up", "above", "over", "more", "faster"].includes(after[1])) { return { spec: `${whole(n)}+`, used: used + 2 }; }
      if (["κατω", "below", "under", "less", "down", "slower"].includes(after[1])) { return { spec: `${whole(n)}-`, used: used + 2 }; }
    }
    if (after[0] === "+") return { spec: `${whole(n)}+`, used: used + 1 };
    if (near === "above") return { spec: `${whole(n)}+`, used };
    if (near === "below") return { spec: `${whole(n)}-`, used };
    if (about) {
      const r = Math.round(n);
      return { spec: `${r - 2}-${r + 2}`, used };
    }
    const named = used > 1 || /bpm$/.test(list[at].w);
    if (!named && (n < BARE_BPM_MIN || n > BARE_BPM_MAX)) return null;
    return { spec: Number.isInteger(n) ? `${n}-${n}` : whole(n), used };
  }

  const understood = clauses.filter(c => !c.key.startsWith("free:")).length;
  if (!understood || unwritable) return null;
  // «υφή χωρίς μελωδία» says `melody:0-3` twice: once is enough.
  const seen = new Set<string>();
  let query = "";
  let prev = "";
  for (const c of clauses) {
    const text = clauseText(c);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    if (c.orPrev && prev) {
      // `a b OR c` is a AND (b OR c): an OR joins two clauses only when each is one term or an OR run.
      if (!orRun(prev) || !orRun(text)) return null;
      query += ` OR ${text}`;
    } else query += query ? ` ${text}` : text;
    prev = text;
  }
  return { query, understood, free };
}

const orRun = (text: string) => text.split(" ").every((t, k) => (k % 2 ? t === "OR" : t !== "OR"));
const flip = (token: string) => (token === "OR" ? token : token.startsWith("-") ? token.slice(1) : `-${token}`);

function fieldOf(token: string): string {
  const m = token.replace(/^-/, "").match(/^([a-z_]+):/);
  return m ? m[1] : token.replace(/^-/, "");
}

function clauseText(c: Clause): string {
  if (c.join === "list") {
    // `status:approved,weapon`, `key:8A,9A`; negated, `-status:avoid,retired`.
    const field = fieldOf(c.parts[0]);
    const values = c.parts.map(p => p.replace(/^-?[a-z_]+:/, ""));
    return `${c.neg ? "-" : ""}${field}:${values.join(",")}`;
  }
  if (c.join === "or") {
    if (c.neg) return c.parts.map(p => `-${p}`).join(" ");
    return c.parts.join(" OR ");
  }
  return c.parts.join(" ");
}

/** A longer text is pasted, not asked: the row stays away (and the reader never runs on it per keystroke). */
export const ASK_MAX_CHARS = 300;
export const ASK_MAX_WORDS = 40;

/** The phrase to read, or null: a field of at least `ASK_MIN_WORDS` words with no search token in it (no `field:`,
 *  no `-term`, no quotes, no `OR`, no `never_played`-style word), or any text after a leading «?»; never more than
 *  `ASK_MAX_CHARS` characters or `ASK_MAX_WORDS` words. */
export function askPhrase(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > ASK_MAX_CHARS || trimmed.split(/\s+/).length > ASK_MAX_WORDS) return null;
  if (trimmed.startsWith("?")) {
    const rest = trimmed.slice(1).trim();
    return rest ? rest : null;
  }
  const tokens = tokenizeQuery(trimmed);
  if (tokens.length < ASK_MIN_WORDS) return null;
  for (const t of tokens) {
    if (t.field || t.neg || t.quoted || t.value === "OR" || t.value.includes("_")) return null;
  }
  return trimmed;
}

/** The suggestions' first row for what the field holds, or null. Never a row that would run the typed text unchanged. */
export function askSuggestion(text: string, artists?: readonly ArtistEntry[] | null): Suggestion | null {
  const phrase = askPhrase(text);
  if (!phrase) return null;
  const result = translatePhrase(phrase, artists);
  if (!result || result.query === text.trim()) return null;
  return { kind: "ask", query: result.query, needle: "", from: 0, to: text.length };
}
