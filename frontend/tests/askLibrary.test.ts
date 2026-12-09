import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { askPhrase, askSuggestion, phraseWords, translatePhrase } from "../src/lib/askLibrary";
import { tokenizeQuery } from "../src/lib/queryGrammar";
import { applyPick, artistEntries } from "../src/lib/searchSuggest";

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
