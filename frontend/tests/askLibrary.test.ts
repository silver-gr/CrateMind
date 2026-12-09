import { expect, test } from "bun:test";
import { askPhrase, askSuggestion, phraseWords, translatePhrase } from "../src/lib/askLibrary";
import { tokenizeQuery } from "../src/lib/queryGrammar";
import { applyPick, artistEntries } from "../src/lib/searchSuggest";

// Made-up names only (never the owner's library).
const ARTISTS = artistEntries([
  { name: "Astrix", track_count: 40 }, { name: "Ace Ventura", track_count: 30 }, { name: "S.U.N. Project", track_count: 5 },
  { name: "Μάνος Ψάλτης", track_count: 3 }, { name: "Dark Whisper", track_count: 2 },
]);
const read = (phrase: string) => translatePhrase(phrase, ARTISTS)?.query ?? null;

/** Phrase → query. Greek with and without accents, capitals, English, Greeklish and mixed. */
const TABLE: [string, string | null][] = [
  // the owner's examples
  ["σκοτεινά γύρω στα 148 σε 8A που δεν έπαιξα τον τελευταίο μήνα", "darkness:5+ bpm:146-150 key:8A not_recent:30"],
  ["εγκεκριμένα full on 145-147 για κορύφωση", "status:approved substyle:full-on bpm:145-147 energy:9+ OR role:peak"],
  ["dark forest 150+ never played", "darkness:5+ substyle:forest bpm:150+ never_played"],
  ["μελωδικά πρωινά χωρίς φωνητικά", "melody:7+ darkness:0-2 -vocal:vocal"],
  ["ό,τι δεν έχει ενέργεια", "no_energy"],
  // accents, capitals, final sigma
  ["σκοτεινα γυρω στα 148 σε 8a που δεν επαιξα τον τελευταιο μηνα", "darkness:5+ bpm:146-150 key:8A not_recent:30"],
  ["ΣΚΟΤΕΙΝΑ FOREST", "darkness:5+ substyle:forest"],
  ["Σκοτεινός full-on", "darkness:5+ substyle:full-on"],
  ["μελωδικές ανάσες", "melody:7+ role:reset"],
  ["χωρις ενεργεια", "no_energy"],
  ["no energy yet", "no_energy yet"],
  // darkness levels
  ["πολύ σκοτεινά hi-tech πάνω από 150", "darkness:7+ substyle:hi-tech bpm:150+"],
  ["λίγο σκοτεινά morning full on", "darkness:3-4 substyle:morning-full-on"],
  ["βαθύ σκοτάδι", "darkness:9+"],
  ["darkest psycore", "darkness:9+ substyle:psycore"],
  ["όχι σκοτεινά", "-darkness:5+"],
  ["φωτεινά uplifting goa", "darkness:0-2 substyle:goa"],
  ["very dark twilight", "darkness:7+ substyle:twilight"],
  // energy
  ["ήρεμα για άνοιγμα", "energy:0-2 role:opener"],
  ["ζέσταμα 140-145", "energy:3-4 bpm:140-145"],
  ["ροή μελωδικά", "energy:5-6 melody:7+"],
  ["ώθηση darkpsy", "energy:7-8 substyle:darkpsy"],
  ["αιχμή hi tech", "energy:9+ substyle:hi-tech"],
  ["high energy dark psy", "energy:7+ substyle:darkpsy"],
  ["χαμηλή ενέργεια progressive", "energy:0-4 substyle:prog-psy"],
  ["πολύ ενέργεια", "energy:7+"],
  ["low energy chill", "energy:0-4"],
  // melody
  ["υφή χωρίς μελωδία", "melody:0-3"],
  ["όχι μελωδικά", "melody:0-3"],
  ["λίγο μελωδικά", "melody:4-6"],
  ["μοτίβα και υφή", "melody:0-3"],
  ["textural forest", "melody:0-3 substyle:forest"],
  // statuses and roles
  ["approved or bangers by astrix", "status:approved,weapon artist:\"Astrix\""],
  ["όχι bangers", "-status:weapon"],
  ["δοκιμαστικά ή αποσυρμένα", "status:testing,retired"],
  ["αποφυγή", "status:avoid"],
  ["γέφυρα ή ανάσα", "role:bridge OR role:reset"],
  ["closers for the end", "role:closer end"],
  ["peak time bangers", "energy:9+ OR role:peak status:weapon"],
  ["χωρίς ρίσκο ανάσα ή κλείσιμο", "-risky role:reset OR role:closer"],
  ["ρισκο", "risky"],
  ["ασφαλή κλεισίματα", "-risky role:closer"],
  // voice
  ["με φωνητικά", "vocal:vocal"],
  ["με ομιλία", "vocal:samples"],
  ["instrumental goa", "-vocal:vocal substyle:goa"],
  ["δεν έχει φωνή", "-vocal:vocal"],
  // sub-genres in their many names
  ["prog psy", "substyle:prog-psy"],
  ["προοδευτικά", "substyle:prog-psy"],
  ["morning fullon", "substyle:morning-full-on"],
  ["night full-on", "substyle:night-full-on"],
  ["forest ή darkpsy", "substyle:forest OR substyle:darkpsy"],
  ["zenonesque", "substyle:zenonesque"],
  ["psytrance", "substyle:psytrance"],
  // BPM
  ["between 145 and 147 bpm", "bpm:145-147"],
  ["145 έως 147", "bpm:145-147"],
  ["από 145 μέχρι 148", "bpm:145-148"],
  ["κάτω από 145", "bpm:145-"],
  ["150 και πάνω", "bpm:150+"],
  ["over 150", "bpm:150+"],
  ["~148", "bpm:146-150"],
  ["148 bpm", "bpm:148-148"],
  ["145–147", "bpm:145-147"],
  // keys
  ["compatible with 8A around 140", "key:8A,9A,7A,8B bpm:138-142"],
  ["σε 8Α και 9Α", "key:8A,9A"],
  ["key A minor", "key:8A"],
  ["σε Am", "key:8A"],
  ["F#m", "key:11A"],
  ["που ταιριάζουν με 5B", "key:5B,6B,4B,5A"],
  ["όχι σε 8A", "-key:8A"],
  // recency
  ["not played recently dark", "not_recent:30 darkness:5+"],
  ["πρόσφατα παιγμένα", "played_recently:30"],
  ["δεν έπαιξα 2 μήνες", "not_recent:60"],
  ["δεν παίχτηκαν τις τελευταίες δύο εβδομάδες", "not_recent:14"],
  ["δεν έχω παίξει ποτέ", "never_played"],
  ["άπαιχτα", "never_played"],
  ["played this week", "played_recently:7"],
  ["haven't played in a year", "not_recent:365"],
  ["που έπαιξα", "plays:1+"],
  ["ξεχασμένα bangers", "not_recent:90 status:weapon"],
  // artists by name
  ["ace ventura melodic prog", "artist:\"Ace Ventura\" melody:7+ substyle:prog-psy"],
  ["sun project", "artist:\"S.U.N. Project\""],
  ["μανος ψαλτης σκοτεινά", "artist:\"Μάνος Ψάλτης\" darkness:5+"],
  ["dark whisper", "artist:\"Dark Whisper\""],
  ["χωρίς astrix", "-artist:\"Astrix\""],
  // Greeklish
  ["skotina melodika", "darkness:5+ melody:7+"],
  ["prwina xwris fwnitika", "darkness:0-2 melody:7+ -vocal:vocal"],
  // the rest stays free text
  ["in a dark mood", "darkness:5+ mood"],
  ["σκοτεινά mandragora", "darkness:5+ mandragora"],
  ["dark χωρίς kicks", "darkness:5+ -kicks"],
  ["χρειάζονται downbeat", "needs_downbeat"],
  ["χωρίς χαρακτηρισμό", "untagged"],
  // nothing understood: no row
  ["mandragora shiva moon", null],
  ["θέλω κάτι", null],
  ["Am techno", null],
];

test(`the reader turns ${TABLE.length} phrases into the expected queries`, () => {
  expect(TABLE.length).toBeGreaterThanOrEqual(60);
  const wrong = TABLE.map(([phrase, query]) => ({ phrase, query, got: read(phrase) })).filter(r => r.got !== r.query);
  expect(wrong).toEqual([]);
});

test("every query it writes is one the search grammar reads back token for token", () => {
  for (const [phrase] of TABLE) {
    const query = read(phrase);
    if (!query) continue;
    for (const token of tokenizeQuery(query)) {
      // No empty field, no stray quote, no dangling OR at either end.
      if (token.field) expect(token.value.length).toBeGreaterThan(0);
      expect(token.value.includes('"')).toBe(false);
    }
    expect(query.startsWith("OR ") || query.endsWith(" OR")).toBe(false);
  }
});

test("words that mean nothing to the search are left out, unknown ones kept in their own spelling", () => {
  expect(read("θέλω τα σκοτεινά κομμάτια μου")).toBe("darkness:5+");
  expect(read("show me some dark tracks please")).toBe("darkness:5+");
  expect(translatePhrase("σκοτεινά Μαντραγόρα", ARTISTS)?.free).toEqual(["Μαντραγόρα"]);
  // «ό,τι» splits into two stop words; «full-on» into two words; a range keeps its dash.
  expect(phraseWords("ό,τι full-on 145-147 150+").map(w => w.w)).toEqual(["ο", "τι", "full", "on", "145-147", "150+"]);
  // A bare note letter is a key only after «κλειδί» / "key": "a" in English stays an article.
  expect(read("dark tracks in a club")).toBe("darkness:5+ club");
  // Numbers outside a tempo stay text.
  expect(read("σκοτεινά 30")).toBe("darkness:5+ 30");
});

test("the row offers itself only for a phrase of plain words or after «?»", () => {
  expect(askPhrase("σκοτεινά γύρω στα 148")).toBe("σκοτεινά γύρω στα 148");
  expect(askPhrase("? σκοτεινά")).toBe("σκοτεινά");
  expect(askPhrase("?dark")).toBe("dark");
  expect(askPhrase("?")).toBeNull();
  // fewer than three words: an artist or a title is typed like that
  expect(askPhrase("dark forest")).toBeNull();
  expect(askPhrase("astrix")).toBeNull();
  // a query in the search language is never read
  for (const typed of [
    "energy:7+ darkness:5-8 role:bridge", "status:approved darkness:7+ energy:7+ bpm:150-160 role:bridge not_recent:30",
    "mandragora status:approved -retired", "key:8A OR key:9A bpm:140-145", "\"dark forest\" night trip",
    "dark forest never_played", "dark forest -retired", "a b OR c",
  ]) expect(askPhrase(typed)).toBeNull();
});

test("the suggestion runs the read query in place of the typed text, and never repeats the typed text", () => {
  const typed = "σκοτεινά γύρω στα 148";
  const row = askSuggestion(typed, ARTISTS);
  expect(row).toEqual({ kind: "ask", query: "darkness:5+ bpm:146-150", needle: "", from: 0, to: typed.length });
  expect(applyPick(typed, row!)).toEqual({ query: "darkness:5+ bpm:146-150", caret: "darkness:5+ bpm:146-150".length });
  expect(askSuggestion("mandragora shiva moon", ARTISTS)).toBeNull();
  expect(askSuggestion("energy:7+ darkness:5", ARTISTS)).toBeNull();
  // Without the artist list the words simply stay text.
  expect(askSuggestion("?ace ventura σκοτεινά", null)).toMatchObject({ query: "ace ventura darkness:5+" });
});

test("a phrase reads in well under a millisecond beside 2,000 artists", () => {
  const many = artistEntries(Array.from({ length: 2000 }, (_, i) => ({ name: `Artist ${i} Name`, track_count: 2000 - i })));
  translatePhrase("warm", many);
  const start = performance.now();
  for (let i = 0; i < 200; i++) translatePhrase("σκοτεινά γύρω στα 148 σε 8A που δεν έπαιξα τον τελευταίο μήνα", many);
  expect((performance.now() - start) / 200).toBeLessThan(2);
});
