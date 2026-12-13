import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { energyMapAxes, energyMapTitle } from "../src/lib/energyMapAxes";
import { axisLabel } from "../src/lib/labels";
import { bandBarQuery, bandBars, roleBars } from "../src/lib/tasteProfile";

const BANDS: [number, number][] = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]];
const HIGH_TO_LOW = [...BANDS].reverse();
// The DJ profile's bands: the first starts at 0, so a stored 0 (it reads in the lowest band) is counted.
const DJ_BANDS: [number, number][] = [[0, 2], [3, 4], [5, 6], [7, 8], [9, 10]];
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("energyMapAxes", () => {
  test("DJ cell queries for all 25 band pairs are energy × darkness over the taste bands, the lowest from 0", () => {
    const axes = energyMapAxes("dj");
    expect(axes.cols.field).toBe("energy");
    expect(axes.rows.field).toBe("darkness");
    expect(axes.cols.bands).toEqual(DJ_BANDS);
    expect(axes.rows.bands).toEqual([...DJ_BANDS].reverse());
    for (const d of DJ_BANDS) {
      for (const e of DJ_BANDS) {
        expect(axes.cellQuery(e, d)).toBe(`energy:${e[0]}-${e[1]} darkness:${d[0]}-${d[1]}`);
      }
    }
    expect(axes.cellQuery(axes.cols.bands[0], axes.rows.bands[4])).toBe("energy:0-2 darkness:0-2");
    expect(axes.cellQuery(axes.cols.bands[4], axes.rows.bands[0])).toBe("energy:9-10 darkness:9-10");
  });

  test("the DJ axes name their bands in display order; therapy's have no names", () => {
    const axes = energyMapAxes("dj");
    expect(axes.cols.names).toEqual(["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή"]);
    expect(axes.rows.names).toEqual(["βαθύ σκοτάδι", "πολύ", "αρκετό", "λίγο", "καθόλου"]);
    const therapy = energyMapAxes("therapy");
    expect(therapy.cols.names).toBeUndefined();
    expect(therapy.rows.names).toBeUndefined();
  });

  test("histogram bars: a band's name, count and search; a label maps back to its search", () => {
    expect(bandBars("energy", [3, 0, 5, 1, 2])).toEqual([
      { label: "ηρεμία", value: 3, query: "energy:0-2" }, { label: "ζέσταμα", value: 0, query: "energy:3-4" },
      { label: "ροή", value: 5, query: "energy:5-6" }, { label: "ώθηση", value: 1, query: "energy:7-8" },
      { label: "αιχμή", value: 2, query: "energy:9-10" },
    ]);
    expect(bandBars("darkness", []).map(bar => bar.value)).toEqual([0, 0, 0, 0, 0]);
    expect(bandBarQuery("darkness", "βαθύ σκοτάδι")).toBe("darkness:9-10");
    expect(bandBarQuery("darkness", "καθόλου")).toBe("darkness:0-2");
    expect(bandBarQuery("energy", "7")).toBeNull();
  });

  test("role bars: the four offered roles in Greek, an older role only when it has tracks", () => {
    expect(roleBars({})).toEqual([
      { label: "άνοιγμα", value: 0, code: "opener" }, { label: "γέφυρα", value: 0, code: "bridge" },
      { label: "ανάσα", value: 0, code: "reset" }, { label: "κλείσιμο", value: 0, code: "closer" },
    ]);
    const bars = roleBars({ bridge: 4, peak: 2, builder: 0, afterhours: 1 });
    expect(bars.map(bar => bar.label)).toEqual(["άνοιγμα", "γέφυρα", "ανάσα", "κλείσιμο", "κορύφωση", "afterhours"]);
    expect(bars.find(bar => bar.label === "κορύφωση")).toEqual({ label: "κορύφωση", value: 2, code: "peak" });
  });

  test("therapy maps valence (cols) by arousal (rows, high to low)", () => {
    const axes = energyMapAxes("therapy");
    expect(axes.cols.field).toBe("valence");
    expect(axes.rows.field).toBe("energy");
    expect(axes.cols.bands).toEqual(BANDS);
    expect(axes.rows.bands).toEqual(HIGH_TO_LOW);
    expect(axes.cellQuery([3, 4], [9, 10])).toBe("valence:3-4 energy:9-10");
    for (const c of BANDS) {
      for (const r of BANDS) {
        expect(axes.cellQuery(c, r)).toBe(`valence:${c[0]}-${c[1]} energy:${r[0]}-${r[1]}`);
      }
    }
  });

  test("therapy labels come from axisLabel", () => {
    const axes = energyMapAxes("therapy");
    expect(axes.cols.label).toBe(axisLabel("valence", "therapy"));
    expect(axes.rows.label).toBe(axisLabel("energy", "therapy"));
    expect(axes.cols.legend).toBe("Συναισθηματικό σθένος →");
    expect(axes.rows.legend).toBe("Διέγερση ↑");
  });

  test("DJ keeps its legend copy; the page title follows the profile", () => {
    const axes = energyMapAxes("dj");
    expect(axes.cols.label).toBe("Ενέργεια");
    expect(axes.cols.legend).toBe("← χαμηλή ενέργεια · υψηλή ενέργεια →");
    expect(axes.rows.legend).toBe("↑ βαθύ σκοτάδι");
    expect(energyMapTitle("dj")).toBe("Χάρτες ενέργειας");
    expect(energyMapTitle("therapy")).toBe("Χάρτης συναισθήματος");
  });
});

describe("EnergyMaps source contract", () => {
  const page = source("pages/EnergyMaps.tsx");
  const counts = source("lib/energyMapCounts.ts");

  test("the reveal runs once on mount: no key", () => {
    expect(page).toMatch(/useReveal\(containerRef\);/);
  });

  test("the role bars are labelled in Greek, and the page's own «Library» word is gone", () => {
    expect(page).toContain("roleBars(roles)");
    expect(page).not.toMatch(/label: r\.code/);
    expect(page).not.toContain("Κλικ → Library");
  });

  test("therapy keeps its ten-step counts; the DJ histograms count the bands", () => {
    expect(counts).toContain("Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`)");
    expect(counts).toContain("Array.from({ length: 10 }, (_, i) => `valence:${i + 1}`)");
    expect(counts).toContain('bandQuery("energy", i + 1)');
    expect(counts).toContain('bandQuery("darkness", i + 1)');
  });

  test("therapy skips the role: count calls and keeps the 25 grid calls on cellQuery", () => {
    expect(counts).toMatch(/therapy\s*\?\s*Promise\.resolve\(\{\}\)\s*:\s*Promise\.all/);
    expect(counts).toMatch(/axes\.rows\.bands\.map\([\s\S]*?axes\.cols\.bands\.map\([\s\S]*?axes\.cellQuery\(/);
  });

  test("the therapy copy names the Library and the scan in Greek", () => {
    const therapy = page.slice(page.indexOf("  therapy: {"), page.indexOf("};", page.indexOf("  therapy: {")));
    expect(therapy).not.toMatch(/Library|import\/scan/);
    expect(therapy).toContain("Κλικ σε μπάρα → Αρχεία φιλτραρισμένα σε αυτή τη διέγερση.");
    expect(therapy).toContain("Κάνε σάρωση ή εισαγωγή");
  });

  test("the DJ copy says «ενέργεια» for energy, never «ένταση»", () => {
    const dj = page.slice(page.indexOf("  dj: {"), page.indexOf("  therapy: {"));
    expect(dj.length).toBeGreaterThan(100);
    expect(dj).not.toMatch(/[έΈ]ντασ/);
    expect(dj).not.toMatch(/Library|import\/scan/);
    expect(dj).toContain("Κατανομή ενέργειας");
  });

  test("the view switcher takes the map's title from the profile", () => {
    expect(source("lib/libraryViews.ts")).toContain("energyMapTitle(profile)");
  });

  test("a Library view: every count is taken within the search, a click narrows it, and only the latest load lands", () => {
    expect(page).toContain("export default function EnergyMaps({ query, onQuery }: LibraryViewProps)");
    expect(page).not.toContain("PageHeader");
    expect(page).not.toContain("useNavigate");
    expect(page).toContain("api.trackCount(q, scope, signal)");
    expect(page).toContain("onQuery(narrowQuery(query, q))");
    expect(source("lib/useVerifiedRead.ts")).toContain("if (request.signal.aborted) return null;");
    expect(page).toContain("QUERY_SETTLE_MS");
    expect(page).toContain("Κανένα κομμάτι σε αυτή την αναζήτηση");
    // The view's width decides its layout, never the window's; the last panel ends clear of the floating buttons.
    expect(page).not.toMatch(/\b(sm|md|lg|xl):/);
    expect(page).toContain("@4xl/view:");
    expect(page).toContain("pb-24");
  });
});
