import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fieldValues, serializeTokens, setFieldValues, tokenizeQuery } from "../src/lib/queryGrammar";
import { artistPickQuery } from "../src/lib/libraryArtists";

// The same fixture pins the Python tokenizer (backend/tests/test_query_grammar.py).
const cases = JSON.parse(
  readFileSync(new URL("../../backend/tests/fixtures/query_grammar.json", import.meta.url), "utf8"),
) as { query: string; tokens: unknown[]; serialized: string }[];

describe("shared query grammar", () => {
  for (const [i, c] of cases.entries()) {
    test(`case ${i}: ${JSON.stringify(c.query)}`, () => {
      expect(tokenizeQuery(c.query)).toEqual(c.tokens);
      expect(serializeTokens(tokenizeQuery(c.query))).toBe(c.serialized);
    });
  }
});

describe("several values of one field (the «Καλλιτέχνες» tab)", () => {
  test("fieldValues lists the positive values as typed, once each, without the wildcard and the negated ones", () => {
    expect(fieldValues('bpm:140 artist:Astrix -artist:Ace artist:* ARTIST:"Ψυχή" artist:ψυχη', "artist")).toEqual(["Astrix", "Ψυχή"]);
    expect(fieldValues("", "artist")).toEqual([]);
  });

  test("setFieldValues replaces every positive field token, wildcard included, with one run at the end", () => {
    expect(setFieldValues("bpm:140-150 artist:Astrix -artist:Ace artist:*", "artist", ["Infected Mushroom"]))
      .toBe('bpm:140-150 -artist:Ace artist:"Infected Mushroom"');
    expect(setFieldValues("", "artist", ["Ace Ventura", "Astrix"])).toBe('artist:"Ace Ventura" OR artist:"Astrix"');
    expect(setFieldValues('status:approved artist:"Ψυχή" ARTIST:other -artist:x', "artist", [])).toBe("status:approved -artist:x");
  });

  test("a term keeps its meaning when its OR neighbour goes, and no OR is left dangling", () => {
    // The backend's groups: OR joins a term to the next, the rest is AND (services/search.py `_groups`).
    expect(setFieldValues("key:8A OR artist:X bpm:140", "artist", [])).toBe("key:8A bpm:140");
    expect(setFieldValues("artist:X OR key:8A", "artist", [])).toBe("key:8A");
    expect(setFieldValues("key:8A OR artist:X OR key:9A", "artist", [])).toBe("key:8A OR key:9A");
    expect(setFieldValues('artist:"A" OR artist:"B"', "artist", [])).toBe("");
    // The new run is a group of its own: no OR joins it to the term before it.
    expect(setFieldValues("key:8A OR key:9A", "artist", ["A", "B"])).toBe('key:8A OR key:9A artist:"A" OR artist:"B"');
    // A quoted "OR" and a field's OR value are terms, not the operator.
    expect(setFieldValues('"OR" title:OR artist:X', "artist", [])).toBe('"OR" title:OR');
  });

  test("a click shows one artist and takes the only one off; Cmd-click adds one or takes just that one out", () => {
    expect(artistPickQuery("bpm:140", "Astrix", false)).toBe('bpm:140 artist:"Astrix"');
    expect(artistPickQuery('bpm:140 artist:"Astrix"', "astrix", false)).toBe("bpm:140");
    expect(artistPickQuery('bpm:140 artist:"Astrix"', "Ace Ventura", false)).toBe('bpm:140 artist:"Ace Ventura"');
    expect(artistPickQuery('bpm:140 artist:"Astrix"', "Ace Ventura", true)).toBe('bpm:140 artist:"Astrix" OR artist:"Ace Ventura"');
    const three = 'artist:"A" OR artist:"B" OR artist:"C" status:approved';
    expect(artistPickQuery(three, "B", true)).toBe('status:approved artist:"A" OR artist:"C"');
    // A plain click on one of several shows that one alone.
    expect(artistPickQuery(three, "B", false)).toBe('status:approved artist:"B"');
    expect(artistPickQuery('artist:"A"', "A", true)).toBe("");
  });
});
