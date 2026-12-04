import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { bottomRoom, SuggestionListbox } from "../src/components/SearchSuggestions";
import { NAV_BAR_BOTTOM_LIFT } from "../src/lib/navBar";
import { comboboxAttrs, type Suggestion } from "../src/lib/searchSuggest";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const none = () => {};

const OPTIONS: Suggestion[] = [
  { kind: "artist", name: "Astrix", count: 44, needle: "astr", from: 0, to: 4 },
  { kind: "artist", name: "Master Astro", count: 1, needle: "astr", from: 0, to: 4 },
  { kind: "track", id: 7, title: "Dark Astral Journey", artist: "Someone", needle: "astr", from: 0, to: 4 },
  { kind: "track", id: 8, title: "Astral <b>", artist: "", needle: "astr", from: 0, to: 4 },
];
const list = (grouped: boolean, active: number) => renderToStaticMarkup(
  <SuggestionListbox id="l" label="Προτάσεις αναζήτησης" grouped={grouped} options={OPTIONS} active={active} onActive={none} onLeave={none} onPick={none} />,
);

test("the grouped list is a listbox of two named groups whose options carry the highlight", () => {
  const html = list(true, 1);
  expect(html).toMatch(/^<div role="listbox" id="l" aria-label="Προτάσεις αναζήτησης">/);
  expect(html.match(/role="group"/g)).toHaveLength(2);
  expect(html).toContain('<div role="group" aria-labelledby="l-artist"><div id="l-artist" role="presentation" class="micro-label px-2 pt-1.5 pb-1 text-cm-faint">Καλλιτέχνες</div>');
  expect(html).toContain('<div role="group" aria-labelledby="l-track"><div id="l-track" role="presentation" class="micro-label px-2 pt-1.5 pb-1 text-cm-faint">Κομμάτια</div>');
  expect([...html.matchAll(/role="option" id="(l-\d)" aria-selected="(true|false)"/g)].map(m => [m[1], m[2]]))
    .toEqual([["l-0", "false"], ["l-1", "true"], ["l-2", "false"], ["l-3", "false"]]);
  // Artists come before tracks in the markup, as in the options: the arrows walk the list top to bottom.
  expect(html.indexOf('id="l-1"')).toBeLessThan(html.indexOf('id="l-track"'));
  expect(html).toContain('<mark class="bg-transparent font-semibold text-cm-cyan">Astr</mark>ix');
  expect(html).toContain('Master <mark class="bg-transparent font-semibold text-cm-cyan">Astr</mark>o');
  expect(html).toContain('44<span class="sr-only"> κομμάτια</span>');
  expect(html).toContain('1<span class="sr-only"> κομμάτι</span>');
  expect(html).toContain('<span class="max-w-[45%] shrink-0 truncate text-xs text-cm-muted">Someone</span>');
  expect(html.match(/text-cm-muted/g)).toHaveLength(1); // a track without a shown artist has no artist cell
  expect(html).toContain("&lt;b&gt;");
  // The highlight is aria-selected only, and nothing here is an open surface.
  expect(html).toContain("aria-selected:bg-(--cm-hover)");
  expect(html).not.toContain("data-state");
  expect(html).not.toContain("menu-item");
  expect(html).not.toContain("hover:");
});

test("with nothing highlighted no option is selected, and a single list has no groups", () => {
  expect(list(true, -1)).not.toContain('aria-selected="true"');
  const html = list(false, 0);
  expect(html).not.toContain('role="group"');
  expect(html).not.toContain("Καλλιτέχνες");
  expect(html).toMatch(/^<div role="listbox" id="l" aria-label="Προτάσεις αναζήτησης"><div role="option" id="l-0" aria-selected="true"/);
  expect(html.match(/role="option"/g)).toHaveLength(4);
});

test("the field is a combobox that points at the list only while it is open", () => {
  const closed = renderToStaticMarkup(<input {...comboboxAttrs(false, "l", -1)} />);
  expect(closed).toContain('role="combobox"');
  expect(closed).toContain('aria-autocomplete="list"');
  expect(closed).toContain('aria-expanded="false"');
  expect(closed).toContain('autoComplete="off"');
  expect(closed).not.toContain("aria-controls");
  expect(closed).not.toContain("aria-activedescendant");
  expect(renderToStaticMarkup(<input {...comboboxAttrs(false, "l", 2)} />)).not.toContain("aria-activedescendant");
  const open = renderToStaticMarkup(<input {...comboboxAttrs(true, "l", 2)} />);
  expect(open).toContain('aria-expanded="true"');
  expect(open).toContain('aria-controls="l"');
  expect(open).toContain('aria-activedescendant="l-2"');
  expect(renderToStaticMarkup(<input {...comboboxAttrs(true, "l", -1)} />)).not.toContain("aria-activedescendant");
});

test("the list never takes the focus, is not an open surface and closes at once", () => {
  const source = read("components/SearchSuggestions.tsx");
  for (const prop of ['role="presentation"', "onOpenAutoFocus={stay}", "onCloseAutoFocus={stay}", "onEscapeKeyDown={stay}", "onMouseDown={stay}"]) expect(source).toContain(prop);
  expect(source).toContain("FADE_IN");
  expect(source).not.toContain("ui/popover");
  expect(source).not.toMatch(/animate-(in|out)/);
  // hasOpenSurface matches an open dialog, menu or listbox by data-state: the list must stay out of it.
  expect(read("lib/keyboardGuard.ts")).toContain('[data-state="open"][role="listbox"]');
});

test("the two query bars keep their own Enter and gain the list without a new list fetch", () => {
  const library = read("pages/Library.tsx");
  expect(library).toMatch(/onSubmit=\{\(e\) => \{\s*e\.preventDefault\(\);\s*runQuery\(query\);\s*\}\}/);
  // The Library's search floats at the table's bottom, so its list opens upwards and stops at the table's top.
  expect(library).toContain('<SuggestionsAnchor suggest={suggest} label="Προτάσεις αναζήτησης" grouped above={tableBox.current?.getBoundingClientRect().top ?? 0}>');
  expect(read("components/SearchSuggestions.tsx")).toContain('side={above === undefined ? "bottom" : "top"}');
  expect(library).toContain("{...suggest.inputProps}");
  // The field's own keys first; an Escape with no list open then leaves the field, which folds the search.
  expect(library).toContain('onKeyDown={event => { const listed = suggest.open; suggest.onKeyDown(event); if (event.key === "Escape" && !listed) event.currentTarget.blur(); }}');
  expect(library).toContain("onChange={(e) => { setQuery(e.target.value); suggest.onInput(e); }}");
  // One list request in the page, made through the cap (lib/libraryLimit.ts); the suggestions add none.
  expect(library.match(/api\.listTracks\b/g)).toHaveLength(1);
  expect(library.match(/loadCapped\(/g)).toHaveLength(1);
  const artists = read("pages/Artists.tsx");
  expect(artists).toContain('<SuggestionsAnchor suggest={suggest} label="Προτάσεις καλλιτεχνών">');
  expect(artists).toContain('aria-label="Αναζήτηση καλλιτέχνη"');
  expect(artists).toMatch(/if \(suggest\.onKeyDown\(e\)\) return;\s*if \(e\.key === "Enter"\) runQuery\(query\);/);
  for (const page of [library, artists]) expect(page).not.toContain("cmdk");
  // The names are read on the field's focus, never on a keystroke; nothing in the suggestions' code asks for a track list.
  const hooks = read("lib/useSearchSuggest.ts");
  expect(hooks.match(/api\.\w+/g)).toEqual(["api.artistNames"]);
  expect(read("lib/searchSuggest.ts")).not.toMatch(/\bapi\b|fetch\(/);
});

test("the Library panel's artist search offers the same names; a pick is the row clicked, and Enter stays its own", () => {
  const panel = read("components/library/LibraryArtists.tsx");
  expect(panel).toContain('<SuggestionsAnchor suggest={suggest} label="Προτάσεις καλλιτεχνών">');
  expect(panel).toContain("compute: value => artistSuggestions(value, artistNames.entries)");
  expect(panel).toContain("{...suggest.inputProps}");
  expect(panel).toContain("onChange={e => { setSearch(e.target.value); suggest.onInput(e); }}");
  // The list's keys first; Enter with no row highlighted and the second Escape are the field's own, as before.
  expect(panel).toMatch(/if \(suggest\.onKeyDown\(e\)\) return;\s*if \(e\.key === "Enter"\) \{\s*const first = shown\[0\];/);
  // A pick never toggles the artist off: it opens the tracks only when the artist is not the current one.
  expect(panel).toContain("if (!isCurrent(pick.name)) onOpenArtist(pick.name);");
  expect(panel).toContain('setView(pick.count === 1 ? "one" : "all");');
  // While the suggestions are open the field controls them, else the panel's own filtered list.
  expect(panel).toContain("aria-controls={suggest.open ? suggest.listId : list.loaded && shown.length > 0 ? listId : undefined}");
});

test("tracks offered for their artist's name stand in a third group, with the mark on the artist", () => {
  const options: Suggestion[] = [
    { kind: "artist", name: "AlpsCore", count: 14, needle: "alps", from: 0, to: 4 },
    { kind: "track", id: 3, title: "Alps Above", artist: "Someone", needle: "alps", from: 0, to: 4 },
    { kind: "track", id: 1, title: "Fury", artist: "AlpsCore", via: "artist", needle: "alps", from: 0, to: 4 },
  ];
  const html = renderToStaticMarkup(
    <SuggestionListbox id="l" label="Προτάσεις αναζήτησης" grouped options={options} active={-1} onActive={none} onLeave={none} onPick={none} />,
  );
  expect(html.match(/role="group"/g)).toHaveLength(3);
  expect(html).toContain('<div id="l-by" role="presentation" class="micro-label px-2 pt-1.5 pb-1 text-cm-faint">Κομμάτια των καλλιτεχνών</div>');
  // The groups keep the options' order, so the arrows still walk top to bottom.
  expect(html.indexOf('id="l-1"')).toBeLessThan(html.indexOf('id="l-by"'));
  expect(html.indexOf('id="l-by"')).toBeLessThan(html.indexOf('id="l-2"'));
  expect(html).toContain('>Fury</span>');
  expect(html).toContain('<mark class="bg-transparent font-semibold text-cm-cyan">Alps</mark>Core</span>');
});

test("the list grows with what it holds, down to the dock (and the nav bar floating over it), never over the decks", () => {
  const root = (vars: Record<string, string>) => ({ style: { getPropertyValue: (name: string) => vars[name] ?? "" } }) as unknown as HTMLElement;
  expect(bottomRoom(root({}))).toBe(0);
  expect(bottomRoom(root({ "--cm-player-height": "248px" }))).toBe(248);
  expect(bottomRoom(root({ "--cm-player-height": "248px", "--cm-dock-clearance": "4.5rem" }))).toBe(248 + NAV_BAR_BOTTOM_LIFT);
  const source = readFileSync(new URL("../src/components/SearchSuggestions.tsx", import.meta.url), "utf8");
  // No fixed cap; it never flips up over the deck lanes.
  expect(source).toContain("max-h-(--radix-popover-content-available-height)");
  expect(source).not.toContain("34rem");
  expect(source).toContain("avoidCollisions={false}");
  expect(source).toContain("bottom: bottomRoom() + 12");
});
