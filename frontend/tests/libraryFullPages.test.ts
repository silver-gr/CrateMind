import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { HistoryIcon, UserRound } from "../src/lib/icons";
import { paneDrawerMode, SET_PANE_DRAWERS } from "../src/lib/librarySplit";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const library = read("pages/Library.tsx");
const panel = read("components/library/LibrarySidePanel.tsx");

test("full-page actions open the set pane and keep the left panel", () => {
  expect(library).toContain('=> openPane(kind, "left")');
  expect(library).toContain("onOpenFullPage={openFullPage}");
  for (const [component, kind, buttonCount] of [["Artists", "artists", 2], ["History", "history", 1]] as const) {
    expect(panel).toContain(`onOpenFullPage("${kind}")`);
    expect(panel).toMatch(new RegExp(`<Library${component}[^>]*onOpenFullPage=\\{openFull${component}\\}`));
    const tab = read(`components/library/Library${component}.tsx`);
    const buttons = tab.match(/<Tip text="Άνοιγμα της πλήρους σελίδας στη στήλη του set">\s*<button type="button" data-local-space onClick=\{onOpenFullPage\}/g);
    expect(buttons).toHaveLength(buttonCount);
    expect(tab).not.toContain(`"/${kind}"`);
  }
  const history = read("components/library/LibraryHistory.tsx");
  expect(history).toContain("openPage: () => { openAfterMenu.current = true; },");
  expect(history).toMatch(/onCloseAutoFocus=\{event => \{[\s\S]*?if \(!openAfterMenu\.current\) return;\s*openAfterMenu\.current = false;\s*event\.preventDefault\(\);\s*onOpenFullPage\(\);/);
});

test("the full bodies occupy the list area, mount only while open, and saving history refreshes sets", () => {
  expect(SET_PANE_DRAWERS.artists).toEqual({ title: "Καλλιτέχνες", icon: UserRound, width: "fill" });
  expect(SET_PANE_DRAWERS.history).toEqual({ title: "Ιστορικό", icon: HistoryIcon, width: "fill" });
  for (const drawer of [SET_PANE_DRAWERS.artists, SET_PANE_DRAWERS.history]) {
    for (const width of [500, 980, 1600]) expect(paneDrawerMode(width, drawer.width)).toBe("overlay");
  }
  expect(library).toContain('{ id: "artists", body: <ArtistsBody embedded onOpenArtist={openArtistFromPane} /> }');
  expect(library).toContain('{ id: "history", body: <PlayHistoryBody embedded onSetSaved={refreshSets} /> }');
  expect(library).toContain("const open = paneDrawer === id && paneLayout.mode !== null;");
  expect(library).toContain("if (!open && !(keepMounted && cratesMounted)) return null;");
});

test("the set pane keeps its toggles and supported links without a mix drawer", () => {
  expect(library).not.toContain('{ id: "mix"');
  expect(library).not.toContain("mixViewOpen");
  expect(library).not.toContain("registerMixView");
  expect(library).toContain('if (paneDrawerRef.current === id) closePane();\n    else openPane(id);');
  expect(library).toContain('isPaneDrawerId(paneParam) && (paneParam === "crates" || paneParam === "analysis")');
});

test("closing a pane restores focus through its toggle", () => {
  expect(library).not.toContain("restoreMixFocus");
  expect(library).toContain('button[aria-controls="${id}"]');
  expect(library).toContain('toggle?.focus({ preventScroll: true });');
});

test("the deck panel contains the sole MixView render site when the strip is present", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const mounts = [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: src })].flatMap(file =>
    (read(file).match(/<MixView\b/g) ?? []).map(() => file));
  // Stage 2b runs without the strip in its own worktree. The strip model activates the one-site pin on merge.
  const hasMixStrip = read("lib/mix/mixView.ts").includes("MIX_STRIP_HEIGHT");
  expect(mounts).toEqual(hasMixStrip ? ["components/DeckViewSlot.tsx"] : []);
});

test("an artist from the full drawer replaces any view with one query navigation and resets scroll", () => {
  // Exercise the same search and scroll callbacks as Library with a URL and a table probe.
  const search = library.slice(library.indexOf("const searchParams ="), library.indexOf("  /* A new search"));
  const openArtist = library.slice(library.indexOf("const queryFromView ="), library.indexOf("  // The switcher:"));
  const script = new Bun.Transpiler({ loader: "ts" }).transformSync(`${search}\n${openArtist}`);
  const makeOpenArtist = new Function("useCallback", "setParams", "tableRef", `${script}\nreturn openArtistFromPane;`);
  for (const view of ["energy", "key", null]) {
    const params = new URLSearchParams({ q: "bpm:140", section: "old", other: "kept" });
    if (view) params.set("view", view);
    const actions: unknown[] = [];
    const choose = makeOpenArtist(
      (callback: unknown) => callback,
      (update: (current: URLSearchParams) => URLSearchParams) => actions.push(update(params).toString()),
      { current: { restoreScroll: (top: number) => actions.push(top) } },
    );
    choose("A & B");
    expect(actions).toEqual([new URLSearchParams({ q: 'artist:"A & B"', other: "kept" }).toString(), 0]);
  }
});
