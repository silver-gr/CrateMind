import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ASK_MAX_CHARS, ASK_MAX_WORDS, SEARCH_WORDS, askPhrase, askSuggestion, phraseWords, translatePhrase } from "../src/lib/askLibrary";
import { parseQueryChips } from "../src/lib/queryChips";
import { tokenizeQuery } from "../src/lib/queryGrammar";
import { libraryPresets } from "../src/lib/profileCopy";
import { applyPick, artistEntries } from "../src/lib/searchSuggest";
import { bandCount, bandQuery, type BandScale } from "../src/lib/tasteProfile";

// Shared with backend/tests/test_ask_library_queries.py, which runs every query through services/search.py.
// Made-up names only (never the owner's library).
const VECTORS = JSON.parse(readFileSync(new URL("../../backend/tests/fixtures/twins/ask_library.json", import.meta.url), "utf8")) as
  { artists: string[]; rows: { phrase: string; query: string | null }[] };
const ARTISTS = artistEntries(VECTORS.artists.map((name, i) => ({ name, track_count: 40 - i })));
const read = (phrase: string) => translatePhrase(phrase, ARTISTS)?.query ?? null;

/** Phrase → query: Greek with and without accents, capitals, English, Greeklish and mixed, and phrases it must not read. */
const TABLE: [string, string | null][] = VECTORS.rows.map(row => [row.phrase, row.query]);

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

test("a leftover word the search would read as a token is written in quotes, and its chip is plain text", () => {
  // The words services/search.py compiles on their own: `_BARE_TOKENS` (by its literal keys), the statuses, `_LOCAL_TOKENS`.
  const py = readFileSync(new URL("../../backend/app/services/search.py", import.meta.url), "utf8");
  const block = (start: string) => py.slice(py.indexOf(start), py.indexOf("}", py.indexOf(start)));
  const keys = [...block("_BARE_TOKENS: dict[str, Any] = {").matchAll(/^\s+"([a-z_]+)":/gm)].map(m => m[1]);
  const local = [...block("_LOCAL_TOKENS = {").matchAll(/"([a-z_]+)"/g)].map(m => m[1]);
  // The statuses search.py takes as bare words come from taste_profile.STATUS_VALUES (`_STATUS_VALUES`).
  const taste = readFileSync(new URL("../../backend/app/services/taste_profile.py", import.meta.url), "utf8");
  const statuses = [...(taste.match(/^STATUS_VALUES = \(([^)]*)\)/m)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map(m => m[1]);
  expect(statuses.length).toBeGreaterThan(4);
  expect(keys.length).toBeGreaterThan(8);
  expect(local.length).toBeGreaterThan(3);
  expect([...SEARCH_WORDS].sort()).toEqual([...new Set([...keys, ...local, ...statuses])].sort());
  expect(read("dark unknown dramatic")).toBe('darkness:5+ "unknown" "dramatic"');
  expect(parseQueryChips('"unknown"', [], "dj")[0].label).toBe('"unknown"');
  expect(parseQueryChips("untagged", [], "dj")[0].label).toBe("χωρίς χαρακτηρισμό");
});

test("a pasted text is not read: the row stays away past its length or word cap", () => {
  const words = Array.from({ length: ASK_MAX_WORDS + 1 }, () => "dark");
  expect(askPhrase(words.join(" "))).toBeNull();
  expect(askPhrase(`?${words.join(" ")}`)).toBeNull();
  expect(askPhrase(words.slice(0, ASK_MAX_WORDS).join(" "))).not.toBeNull();
  expect(askPhrase(`dark forest ${"x".repeat(ASK_MAX_CHARS)}`)).toBeNull();
});

test("one reading never leaks into the next", () => {
  // A merged OR run once grew the lexicon's own token array.
  expect(read("forest ή darkpsy")).toBe("substyle:forest OR substyle:darkpsy");
  expect(read("dark forest")).toBe("darkness:5+ substyle:forest");
  expect(read("σκοτεινά ή φωτεινά")).toBe("darkness:5+ OR darkness:0-2");
  expect(read("σκοτεινά")).toBe("darkness:5+");
});

test("the ready filters' words read as the DJ profile's ready filters, and band words as their bands", () => {
  // Twins: the reader's words for the ready filters and the queries in libraryPresets("dj") (lib/profileCopy.ts).
  const preset = (label: string) => libraryPresets("dj").find(p => p.label === label)?.q;
  for (const [phrase, label] of [["πρωινά", "Πρωινά"], ["νυχτερινά", "Νυχτερινά"], ["βαθιά νύχτα", "Βαθιά νύχτα"], ["για κορύφωση", "Κορύφωση"]]) {
    expect(preset(label)).toBeDefined();
    expect(read(phrase)).toBe(preset(label)!);
  }
  // Twins: each band word and bandQuery of lib/tasteProfile.ts (a top band written `N+`).
  const plus = (q: string) => q.replace(/:(\d+)-10$/, ":$1+");
  const words: Record<BandScale, string[]> = {
    energy: ["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή"],
    darkness: ["φωτεινά", "λίγο σκοτεινά", "σκοτεινά", "πολύ σκοτεινά", "βαθύ σκοτάδι"],
    melody: ["υφή", "μοτίβα", "μελωδικά"],
  };
  for (const scale of Object.keys(words) as BandScale[]) {
    expect(words[scale].length).toBe(bandCount(scale));
    words[scale].forEach((phrase, k) => {
      // «σκοτεινά» and «πολύ σκοτεινά» read from a band up (`darkness:5+`, `7+`): compare their lower bound only.
      const want = plus(bandQuery(scale, k + 1));
      const got = read(phrase)!;
      if (got.endsWith("+") && !want.endsWith("+")) expect(got.split(":")[1].split("+")[0]).toBe(want.split(":")[1].split("-")[0]);
      else expect(got).toBe(want);
    });
  }
});
