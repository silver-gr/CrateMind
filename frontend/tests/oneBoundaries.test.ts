// The border between today's design and «Μία οθόνη» (src/one/), read from the sources. Today's design must not change because the
// new one is there, and taking the new one out must stay a matter of deleting files: each refusal says what to do instead.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const files = [...new Glob("**/*.{ts,tsx,css}").scanSync(root)].sort();

/** Without its comments, which may name what the code may not use; the line numbers stay. */
const codeOf = (text: string) => text.replace(/\/\*[^]*?\*\//g, comment => comment.replace(/[^\n]/g, " ")).replace(/(^|\s)\/\/.*$/gm, "$1");

/** Every hit of `find` as «file:line: what to do instead»; `say` may let a hit pass with null. */
function hits(file: string, text: string, find: RegExp, say: (match: RegExpMatchArray) => string | null): string[] {
  return [...text.matchAll(find)].flatMap(match => {
    const told = say(match);
    return told === null ? [] : [`${file}:${text.slice(0, match.index).split("\n").length}: ${told}`];
  });
}

// ---- Outside src/one/ ----------------------------------------------------------------------------------------------------

const MOUNT = "components/layout/OneMount.tsx";
/** Deleted together with src/one/, so their comments may point into it. */
const GO_WITH_ONE = [MOUNT, "lib/design.ts", "lib/onePrefs.ts"];

function outside(file: string, text: string): string[] {
  return [
    ...hits(file, codeOf(text), /["'`](?:[^"'`\s]*\/)?one\/[^"'`\s]*["'`]/g, ([path]) => file === MOUNT ? null
      : `${path} is reached only through ${MOUNT}, which loads it when it is on. What both designs need belongs in lib/ or components/.`),
    ...hits(file, text, /\bone\//g, () => GO_WITH_ONE.includes(file) ? null
      : "today's files do not name the new screen's folder, or a dead name stays when it goes. Write «Μία οθόνη», or say it in lib/design.ts."),
  ];
}

// ---- Inside src/one/ -----------------------------------------------------------------------------------------------------

/** What belongs to the library or to the sound is one for both designs. A look, a size or a layout never is. */
const SHARED = new Set(["setsLastId", "setClocks", "quantize", "keyFormat", "waveformPalette"]);

const KEEP = "What «Μία οθόνη» remembers goes through setOne() in lib/onePrefs.ts";
function written(name: string | undefined): string | null {
  if (name === undefined) return "write a preference by its plain name, so that this test can read which one it is.";
  if (name === "one") return `${KEEP}, which merges with what stands.`;
  if (name === "design") return "a switch may have to wait: call switchDesign() or useDesignSwitch() of lib/design.ts.";
  return SHARED.has(name) ? null
    : `«${name}» also changes today's design. ${KEEP}; if it belongs to the library or to the sound and both designs should share it, add it to SHARED in this test.`;
}

const TODAYS_LOOK = ["WaveViewMenu", "BackgroundPicker", "SeeThroughSettings", "DeckLayoutSettings", "DeckViewToggles", "TableSizeButton", "useTablePreferences", "FacetFilterPanel"];

function inside(file: string, text: string): string[] {
  const code = codeOf(text);
  const find = (what: RegExp, say: (match: RegExpMatchArray) => string | null) => hits(file, code, what, say);
  return [
    ...find(/["']react-router(?:-dom)?["']/g, () => file === "one/routes.ts" ? null
      : "only one/routes.ts uses the router, or searches of the new screen end up in the history of today's. Another list is openStep(), the same one changed is changeStep() (one/steps.ts); the set is openSet() (one/routes.ts)."),
    ...find(/\bsetPref\(\s*(?:["'](\w+)["'])?/g, ([, name]) => written(name)),
    ...find(/\[\s*\w*\s*,\s*\w+\s*\]\s*=\s*usePref\(\s*(?:["'](\w+)["'])?/g, ([, name]) => written(name)),
    ...find(/\b(?:setItem|localStorage|sessionStorage|indexedDB|preferenceStorage)\b/g, ([name]) => `not ${name}: today's columns, sizes and folds live there. ${KEEP}.`),
    ...find(/\buseResizable\b/g, () => "useResizable stores the sizes of today's design. Sizes come from geometry() in one/layout.ts."),
    ...find(new RegExp(`\\b(?:${TODAYS_LOOK.join("|")})\\b`, "g"), ([name]) => `${name} writes how today's design looks. Draw the choice here and keep it with setOne() (lib/onePrefs.ts).`),
    ...find(/\brememberBlankScroll\b/g, () => "rememberBlankScroll moves the scroll of today's «Αρχεία». Keep the list's own place beside its cursor."),
    ...find(/["'][^"'\s]*\/pages\/[^"'\s]*["']/g, ([path]) => `${path} is a whole page of today's design. Take the part it draws from components/, or write it here.`),
  ];
}

describe("the border holds", () => {
  test("outside src/one/ only the mount names the folder", () => {
    const others = files.filter(file => !file.startsWith("one/"));
    expect(others.length).toBeGreaterThan(300);
    expect(others.flatMap(file => outside(file, readFileSync(root + file, "utf8")))).toEqual([]);
  });

  test("inside it nothing writes, moves or draws over today's design", () => {
    const own = files.filter(file => file.startsWith("one/"));
    expect(own).toContain("one/routes.ts");
    expect(own.flatMap(file => inside(file, readFileSync(root + file, "utf8")))).toEqual([]);
  });
});

describe("the border is watched", () => {
  test("a way in from outside, and the one that is allowed", () => {
    for (const line of ['import { geometry } from "../one/layout";', 'const One = lazy(() => import("../../one/OneScreen"));', "import '@/one/one.css';"]) {
      expect(outside("lib/deckFace.ts", line)[0]).toStartWith("lib/deckFace.ts:1: ");
      expect(outside(MOUNT, line)).toEqual([]);
    }
    expect(outside("lib/design.ts", 'import { x } from "../one/steps";')).toHaveLength(1);
    expect(outside("lib/deckFace.ts", "const a = 1;\n// read by src/one/decks\n")).toEqual([expect.stringMatching(/^lib\/deckFace\.ts:2: today's files do not name/)]);
    expect(outside("lib/design.ts", "// src/one/routes.ts calls it")).toEqual([]);
    expect(outside("lib/phone.ts", 'import { x } from "../phone/ring"; // one of two, one / two')).toEqual([]);
  });

  test("each thing the new screen may not do, and what looks like it but may", () => {
    const refused: [string, RegExp][] = [
      ['import { useNavigate } from "react-router-dom";', /openStep\(\)/],
      ['setPref("background", "threads");', /«background» also changes today's design/],
      ['setPref("one", {});', /setOne\(\)/],
      ['setPref("design", "classic");', /switchDesign\(\)/],
      ["setPref(name, value);", /plain name/],
      ['const [zoom, setZoom] = usePref("waveformZoomBars");', /«waveformZoomBars»/],
      ['const [, setZoom] = usePref("waveformZoomBars");', /«waveformZoomBars»/],
      ['localStorage.getItem("cratemind:colw:v1");', /not localStorage/],
      ['preferenceStorage.setItem("x", "y");', /not preferenceStorage/],
      ['const size = useResizable("x");', /geometry\(\)/],
      ...TODAYS_LOOK.map((name): [string, RegExp] => [`<${name} />`, new RegExp(`${name} writes how`)]),
      ["rememberBlankScroll(12);", /beside its cursor/],
      ['import { Library } from "../../pages/Library";', /whole page of today's design/],
    ];
    for (const [line, why] of refused) {
      const told = inside("one/x.tsx", `const before = 1;\n${line}`);
      expect(told.length, line).toBeGreaterThan(0);
      expect(told[0]).toStartWith("one/x.tsx:2: ");
      expect(told[0]).toMatch(why);
    }
    for (const line of ['setPref("setsLastId", 4);', 'const [format] = usePref("keyFormat");', 'const [on, setOn] = usePref("quantize");', "setOne({ setOpen: true });",
      "// never localStorage: setOne", "/* as useResizable\n   does today */", 'const pages = "https://example.org/a"; // pages/Library.tsx']) {
      expect(inside("one/x.tsx", line), line).toEqual([]);
    }
    expect(inside("one/routes.ts", 'import { useNavigate } from "react-router-dom";')).toEqual([]);
  });
});
