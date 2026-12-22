import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { TOUR_TIPS } from "../src/lib/tourTips";
import { TOUR_GROUPS, tourHref, type TourAnchor, type TourFacts, type TourTarget } from "../src/lib/tour";
import { isLibraryPanelTab } from "../src/lib/prefs";
import { isPaneDrawerId } from "../src/lib/librarySplit";
import { resolveSettingsTarget, SETTINGS_ANCHORS } from "../src/lib/settingsSections";
import { libraryViews } from "../src/lib/libraryViews";
import { THERAPY_HIDDEN_ROUTES } from "../src/lib/capabilities";

const SRC = join(import.meta.dir, "..", "src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

/** Every source file under src/ but the tour's own files (they quote the labels, so they would find themselves). */
const TOUR_FILES = new Set(["lib/tourTips.ts", "lib/tour.ts", "components/TourCoach.tsx", "components/TourBubble.tsx", "components/WhatsNewDialog.tsx"]);
function sourceFiles(dir = SRC, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, rel));
    else if (/\.(ts|tsx|js)$/.test(name) && !TOUR_FILES.has(rel)) out.push(rel);
  }
  return out;
}
const SOURCES = sourceFiles().map(file => read(file));
const inSource = (text: string) => SOURCES.some(source => source.includes(text));

const byId = new Map(TOUR_TIPS.map(tip => [tip.id, tip]));

describe("the registry", () => {
  test("28 tips with unique ids, in the six groups", () => {
    expect(TOUR_TIPS.length).toBe(28);
    expect(byId.size).toBe(28);
    const groups = TOUR_GROUPS.map(group => group.id);
    for (const tip of TOUR_TIPS) expect(groups).toContain(tip.group);
    const counts = groups.map(id => TOUR_TIPS.filter(tip => tip.group === id).length);
    expect(counts).toEqual([2, 8, 3, 3, 9, 3]);
  });

  test("tips run group by group, in the window's order", () => {
    const order = TOUR_GROUPS.map(group => group.id);
    const seen = TOUR_TIPS.map(tip => order.indexOf(tip.group));
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  test("25 ambient tips; the three window-only ones are defaults, controller and stream", () => {
    expect(TOUR_TIPS.filter(tip => tip.ambient).length).toBe(25);
    expect(TOUR_TIPS.filter(tip => !tip.ambient).map(tip => tip.id)).toEqual(["defaults", "controller", "stream"]);
  });

  test("DJ-only and desktop-only tips are the ones the spec names", () => {
    expect(TOUR_TIPS.filter(tip => tip.profile === "dj").map(tip => tip.id)).toEqual(["gaps", "ask", "rating-hints", "auto-set", "prep"]);
    expect(TOUR_TIPS.filter(tip => tip.desktop).map(tip => tip.id)).toEqual(["mirror", "controller"]);
  });
});

describe("the texts", () => {
  test("titles are short, bodies at most two sentences and 300 characters, all Greek", () => {
    for (const tip of TOUR_TIPS) {
      expect(tip.title.trim().split(/\s+/).length, tip.id).toBeLessThanOrEqual(5);
      expect(tip.body.length, tip.id).toBeLessThanOrEqual(300);
      expect(tip.body.split(/(?<=[.!;])\s+/).length, tip.id).toBeLessThanOrEqual(2);
      expect(tip.title, tip.id).toMatch(/[Ͱ-Ͽἀ-῿]/);
      expect(tip.body, tip.id).toMatch(/[Ͱ-Ͽἀ-῿]/);
      for (const banned of ["e.g.", "i.e.", "π.χ."]) expect(tip.body.includes(banned), `${tip.id}: ${banned}`).toBe(false);
    }
  });

  // The labels §3 of the spec checked against the source: each names a control, so each must still exist there.
  const CONTROL_LABELS = [
    "Ανάλυση · μόνο νέα", "Λίστα αντικατάστασης", "Κενά", "Στατιστικά", "Ταξινόμηση κατά ήχο",
    "Κυματομορφή", "Ποιότητα", "Στήλες", "Αυτόματο set…", "Βελτίωση σειράς…", "Εξαγωγή", "Προετοιμασία gig…",
    "Rekordbox (XML)", "Αυτόματη μίξη…", "Κράτα τα cues όλης της λίστας…", "Loop στο μέρος", "Στο τέλος του μέρους",
    "Τονικότητα", "Sync φράσης", "Μετρητής φράσεων", "Βοηθός σημείου μίξης", "Ενέργειες στο τέλος του μέρους", "Mixer",
    "Ρυθμίσεις κυματομορφών", "Shepard Tone", "Elastic Echo", "Now playing για streams", "Έξοδος OSC",
    "Επαλήθευση", "Απλή αναπαραγωγή", "Τέλος set", "στην ώρα", "Κατάλαβα:", "Σκοτεινότητα", "Track", "Οπτικά", "Σύστημα",
    "πίσω", "μπροστά", "Επισήμανση μερών", "Crates",
  ];
  // Quoted in a body but not a control's label: an example, a typed command, a shown value.
  const NOT_CONTROLS = [
    "320 kbps", "σκοτεινά γύρω στα 148 σε 8A που δεν έπαιξα τον τελευταίο μήνα", "sync A", "loop B",
    "επόμενο από το set", "…", "0.0%",
  ];

  test("every control label is in the source, outside the tour's own files", () => {
    for (const label of CONTROL_LABELS) expect(inSource(label), label).toBe(true);
  });

  test("every «…» a body quotes is a checked control label or a listed example", () => {
    const allowed = new Set([...CONTROL_LABELS, ...NOT_CONTROLS]);
    const quoted = TOUR_TIPS.flatMap(tip => [...tip.body.matchAll(/«([^«»]+)»/g)].map(match => match[1]));
    expect(quoted.length).toBeGreaterThan(30);
    for (const label of quoted) expect(allowed.has(label), label).toBe(true);
    // Each listed control label is quoted by some body, so the list does not keep labels no tip names.
    for (const label of CONTROL_LABELS) expect(quoted.includes(label), label).toBe(true);
  });

  test("the labels the bodies name without quotes exist too", () => {
    for (const label of ["Οικογένειες ήχου", "Ρυθμίσεις κυματομορφών", "Λίστα αντικατάστασης", "Αναφορά ηχογράφησης", "Πακέτο για YouTube", "Γρήγορη προετοιμασία…"]) {
      expect(inSource(label), label).toBe(true);
    }
  });
});

describe("anchors", () => {
  const anchors: [string, TourAnchor][] = TOUR_TIPS.flatMap(tip => [tip.anchor, tip.fallback]
    .filter((anchor): anchor is TourAnchor => !!anchor).map(anchor => [tip.id, anchor] as [string, TourAnchor]));

  test("every anchor's text is in its file, with the attribute its selector names", () => {
    expect(anchors.length).toBeGreaterThan(20);
    for (const [id, anchor] of anchors) {
      const source = read(anchor.file);
      expect(source.includes(anchor.text), `${id}: ${anchor.text} in ${anchor.file}`).toBe(true);
      const attributes = [...anchor.selector.matchAll(/\[([a-z-]+)/g)].map(match => match[1]);
      expect(attributes.length, id).toBeGreaterThan(0);
      for (const attribute of attributes) expect(source.includes(attribute), `${id}: ${attribute} in ${anchor.file}`).toBe(true);
    }
  });

  test("a view anchor is the switcher's mark, and every view it names exists", () => {
    const views = new Set(libraryViews("dj").map(view => view.id) as string[]);
    for (const [id, anchor] of anchors) {
      const view = anchor.selector.match(/^\[data-tour="view-([a-z]+)"\]$/);
      if (!view) continue;
      expect(views.has(view[1]), `${id}: ${view[1]}`).toBe(true);
      expect(anchor.text).toBe("`view-${id}`");
    }
    expect(read("components/library/LibraryViewSwitch.tsx")).toContain("<LibraryGlyphButton {...props} label={label} icon={icon} data-tour={id ? `view-${id}` : undefined}");
  });

  test("the new marks sit on their controls", () => {
    expect(read("components/layout/TopBar.tsx")).toContain('<button type="button" data-tour="analysis-waiting"');
    expect(read("components/ProfileEditor.tsx")).toContain('aria-label="Παρόμοιος ήχος" data-tour="similar-sound"');
    const actions = read("components/SetActions.tsx");
    expect(actions).toContain('const label = "Ενέργειες set";');
    expect(actions).toContain('aria-label={label} data-tour="set-menu"');
    expect(read("components/layout/NavBar.tsx")).toContain('aria-label="Αναζήτηση (⌘K)" data-tour="palette"');
    expect(read("pages/PlayHistory.tsx")).toMatch(/data-tour="youtube-pack" onClick=\{\(\) => openSetVideo\(\)\}>[^<]*<Movie[^>]*\/> Πακέτο για YouTube…/);
  });

  test("ambient tips have a place; window-only tips have no relevance rules", () => {
    for (const tip of TOUR_TIPS) {
      if (tip.ambient) expect(!!(tip.where || tip.area), tip.id).toBe(true);
      else {
        expect(tip.needsAnchor, tip.id).toBeUndefined();
        expect(tip.when, tip.id).toBeUndefined();
        expect(tip.area, tip.id).toBeUndefined();
      }
    }
  });
});

describe("targets", () => {
  const targets = (): [string, TourTarget][] => TOUR_TIPS.flatMap(tip => [
    ...(tip.show ? [[tip.id, tip.show] as [string, TourTarget]] : []),
    ...(tip.action ? [[tip.id, tip.action.target] as [string, TourTarget]] : []),
  ]);

  test("only the six closed-switch tips lead to Settings from the bubble, to their own place", () => {
    const toSettings = TOUR_TIPS.filter(tip => tip.action?.label === "Στις Ρυθμίσεις");
    expect(toSettings.map(tip => tip.id)).toEqual(["mirror", "mix-helpers", "pre-trigger", "next-up", "filter-fx", "pure-play"]);
    for (const tip of toSettings) expect(tip.action?.target, tip.id).toEqual(tip.show!);
    expect(byId.get("analysis")?.action).toBeUndefined();
    expect(byId.get("quality")?.action).toEqual({ label: "Άνοιξε τη λίστα", target: { kind: "go", path: "/library", view: "replace" } });
    expect(byId.get("families")?.action).toEqual({ label: "Δες τις οικογένειες", target: { kind: "go", path: "/library", view: "families" } });
    expect(byId.get("palette")?.action).toEqual({ label: "Άνοιξέ την", target: { kind: "palette" } });
    expect(byId.get("prep")?.action).toEqual({ label: "Άνοιξέ τη", target: { kind: "prep" } });
  });

  test("only defaults has no «Δείξε μου»", () => {
    expect(TOUR_TIPS.filter(tip => !tip.show).map(tip => tip.id)).toEqual(["defaults"]);
  });

  test("every Settings target resolves, and an anchor id is a group the window renders", () => {
    const settingsTargets = targets().filter((entry): entry is [string, Extract<TourTarget, { kind: "settings" }>] => entry[1].kind === "settings");
    expect(settingsTargets.length).toBeGreaterThan(8);
    for (const [id, target] of settingsTargets) {
      expect(resolveSettingsTarget(target.target).section, `${id}: ${target.target}`).not.toBeNull();
      if (SETTINGS_ANCHORS.some(anchor => anchor.id === target.target)) {
        // A card's group is written as its heading's id, a small card's (settings/SettingsTile.tsx) as its own `id`.
        expect(inSource(`anchorDomId("${target.target}")`) || inSource(`id="${target.target}" icon=`), `${id}: ${target.target}`).toBe(true);
      }
    }
  });

  test("a Settings tip names its rows as Settings does, and the button leads where the step stands", () => {
    const named = TOUR_TIPS.flatMap(tip => tip.show?.kind === "settings" ? (tip.show.rows ?? []).map(row => [tip, row] as const) : []);
    expect(named.length).toBe(6);
    for (const [tip, row] of named) {
      expect(inSource(`"${row}"`), `${tip.id}: ${row}`).toBe(true);
      expect(tip.action?.target).toEqual(tip.show!);
    }
  });

  test("every page target is a route, every view exists, and DJ-only places belong to DJ-only tips", () => {
    const app = read("app/App.tsx");
    const djViews = new Set(libraryViews("dj").map(view => view.id) as string[]);
    const therapyViews = new Set(libraryViews("therapy").map(view => view.id) as string[]);
    for (const [id, target] of targets()) {
      if (target.kind !== "go") continue;
      expect(app.includes(`<Route path="${target.path}"`), `${id}: ${target.path}`).toBe(true);
      if (target.panel) {
        expect(target.path, id).toBe("/library");
        expect(isLibraryPanelTab(target.panel), id).toBe(true);
      }
      if (target.pane) {
        expect(target.path, id).toBe("/library");
        expect(isPaneDrawerId(target.pane), id).toBe(true);
      }
      if (target.view) {
        expect(target.path, id).toBe("/library");
        expect(target.view === "table" || djViews.has(target.view), `${id}: ${target.view}`).toBe(true);
      }
      const djOnlyView = !!target.view && target.view !== "table" && !therapyViews.has(target.view);
      const djOnlyRoute = THERAPY_HIDDEN_ROUTES.some(route => target.path === route || target.path.startsWith(`${route}/`));
      if (djOnlyView || djOnlyRoute) expect(byId.get(id)?.profile, `${id}: ${target.path} ${target.view ?? ""}`).toBe("dj");
    }
  });

  test("the automix walk opens Crates in the set pane and keeps the track-selection anchor as a fallback", () => {
    const tip = byId.get("automix")!;
    expect(tip.anchor?.selector).toBe('[data-tour="library-crates"]');
    expect(tip.fallback?.selector).toBe("[data-bulk-bar]");
    expect(tip.show).toEqual({ kind: "go", path: "/library", view: "table", pane: "crates" });
    if (tip.show?.kind !== "go") throw new Error("Missing automix destination");
    expect(tourHref(tip.show, "/library", "?q=bpm%3A140&view=energy")).toBe("/library?q=bpm%3A140&pane=crates");
  });

  test("the two former Dashboard tips are relevant on the Library landing route", () => {
    expect(byId.get("palette")?.where?.path).toBe("/library");
    expect(byId.get("mirror")?.where?.path).toBe("/library");
    expect(TOUR_TIPS.some(tip => tip.where?.path === "/dashboard")).toBe(false);
  });
});

describe("relevance rules", () => {
  const facts = (over: Partial<TourFacts> = {}): TourFacts => ({
    path: "/library", view: null, profile: "dj", desktop: true, twoDeck: true,
    loaded: { A: true, B: true }, playing: { A: false, B: false }, recorded: false,
    prefs: { phraseMeter: false, mixPointHelper: false, preTrigger: false, deckNextUp: false, purePlay: false, filterFxA: "none", filterFxB: "none" },
    has: () => false,
    ...over,
  });
  const when = (id: string) => byId.get(id)!.when!;

  test("a deck tip about a closed switch goes once the switch is on", () => {
    expect(when("pre-trigger")(facts())).toBe(true);
    expect(when("pre-trigger")(facts({ prefs: { ...facts().prefs, preTrigger: true } }))).toBe(false);
    expect(when("next-up")(facts({ prefs: { ...facts().prefs, deckNextUp: true } }))).toBe(false);
    expect(when("pure-play")(facts({ prefs: { ...facts().prefs, purePlay: true } }))).toBe(false);
    expect(when("filter-fx")(facts({ prefs: { ...facts().prefs, filterFxB: "echo" } }))).toBe(false);
    expect(when("mix-helpers")(facts({ prefs: { ...facts().prefs, phraseMeter: true } }))).toBe(true);
    expect(when("mix-helpers")(facts({ prefs: { ...facts().prefs, phraseMeter: true, mixPointHelper: true } }))).toBe(false);
  });

  test("deck tips need loaded decks", () => {
    const empty = facts({ loaded: { A: false, B: false } });
    for (const id of ["wave-options", "part-loop-sync", "mix-helpers", "pre-trigger", "next-up", "filter-fx", "pure-play"]) {
      expect(when(id)(empty), id).toBe(false);
    }
    const one = facts({ loaded: { A: true, B: false } });
    expect(when("part-loop-sync")(one)).toBe(false);
    expect(when("mix-helpers")(one)).toBe(false);
    expect(when("wave-options")(one)).toBe(true);
  });

  test("the YouTube tip waits for a recording", () => {
    expect(when("youtube")(facts())).toBe(false);
    expect(when("youtube")(facts({ recorded: true }))).toBe(true);
    expect(when("youtube")(facts({ has: selector => selector === "[data-recording-review]" }))).toBe(true);
  });
});

describe("Settings", () => {
  const settings = read("pages/Settings.tsx");

  test("the four new groups are marked on their cards", () => {
    for (const [id, title] of [["deck-cues", "Cues και βαθμολογία"], ["deck-mixer", "Mixer"], ["deck-play", "Αναπαραγωγή"], ["bpm-key", "Ανάλυση αρχείων ήχου"]]) {
      expect(settings).toContain(`<SettingsCard id={anchorDomId("${id}")} title="${title}"`);
      expect(SETTINGS_ANCHORS.find(anchor => anchor.id === id)?.label).toBe(title);
    }
  });

  test("«Βοήθεια» holds the tips' switch, and the list opens from the top bar's help menu (2026-12-18)", () => {
    expect(settings).not.toContain("openWhatsNew");
    expect(read("components/layout/AppearanceControls.tsx")).toContain("label: whatsNewTitle(tour), onSelect: () => openWhatsNew(tour)");
    expect(settings).toMatch(/<SettingToggle\s+label=\{HINTS_LABEL\}[\s\S]{0,200}updateTourState\(/);
    expect(settings.includes('setPref("whatsNew"')).toBe(false);
  });
});
