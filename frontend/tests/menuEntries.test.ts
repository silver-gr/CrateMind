import { describe, expect, test } from "bun:test";
import { mapMenu, SEPARATOR, shownEntries, tidy, type MenuEntry } from "../src/lib/menus/entries";
import { PRESS_WINDOW_MS, nativeMenuWanted, type MenuPress } from "../src/lib/nativeContextMenu";

const item = (label: string): MenuEntry => ({ type: "item", label, onSelect: () => {} });
const labels = (entries: MenuEntry[]) => entries.map(e => (e.type === "separator" ? "—" : e.label));

describe("tidy", () => {
  test("drops hidden entries (false, null, undefined)", () => {
    expect(labels(tidy([item("a"), false, null, undefined, item("b")]))).toEqual(["a", "b"]);
  });

  test("no separator first, last or twice in a row, also when the items between them are hidden", () => {
    expect(labels(tidy([SEPARATOR, item("a"), SEPARATOR, SEPARATOR, false, SEPARATOR, item("b"), SEPARATOR, false]))).toEqual(["a", "—", "b"]);
    expect(tidy([SEPARATOR, false, SEPARATOR])).toEqual([]);
  });
});

describe("mapMenu", () => {
  test("maps the target for entries and for onOpenChange", () => {
    const seen: [boolean, string][] = [];
    const menu = mapMenu({ entries: (s: string) => [item(s)], onOpenChange: (open, s: string) => seen.push([open, s]) }, (n: number) => `#${n}`);
    expect(labels(menu.entries(7))).toEqual(["#7"]);
    menu.onOpenChange?.(true, 7);
    expect(seen).toEqual([[true, "#7"]]);
  });

  test("a source without onOpenChange maps to a no-op", () => {
    expect(() => mapMenu({ entries: () => [] }, (n: number) => n).onOpenChange?.(true, 1)).not.toThrow();
  });

  test("a target that is gone (a removed set row) shows nothing and never reaches the source", () => {
    // Set Builder: the right-clicked position left the set (removed, or another set opened).
    const rows = [{ position: 0, title: "a" }, { position: 1, title: "b" }];
    let reached = 0;
    const menu = mapMenu(
      { entries: (row: { title: string }) => { reached++; return [item(row.title)]; }, onOpenChange: () => { reached++; } },
      (position: number) => rows.find(row => row.position === position) ?? null,
    );
    expect(labels(menu.entries(1))).toEqual(["b"]);
    rows.pop();
    reached = 0;
    expect(menu.entries(1)).toEqual([]);
    menu.onOpenChange?.(false, 1);
    expect(reached).toBe(0);
  });
});

describe("shownEntries", () => {
  test("builds the entries only while a target is open; after close it keeps the last list", () => {
    let built = 0;
    const menu = { entries: (s: string) => { built++; return [item(s)]; } };
    const open = shownEntries(menu, { value: "row" }, []);
    expect(labels(open)).toEqual(["row"]);
    expect(shownEntries(menu, null, open)).toBe(open);
    expect(built).toBe(1);
  });
});

describe("nativeMenuWanted", () => {
  const noSelection = null;
  const selection = (text: string, contains: boolean) => ({ isCollapsed: text === "", toString: () => text, containsNode: () => contains });
  const wanted = (target: unknown, sel: ReturnType<typeof selection> | null, press: MenuPress | null = null, at = 5000) =>
    nativeMenuWanted(target as never, sel, at, press);

  test("text fields keep the webview menu (Copy/Paste); other inputs and plain elements do not", () => {
    for (const field of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "search" }, { tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "DIV", isContentEditable: true }]) {
      expect(wanted(field, noSelection)).toBe(true);
      // Also when the press found no selection: a field's menu is always the webview's.
      expect(wanted(field, noSelection, { at: 4990, selected: false })).toBe(true);
    }
    expect(wanted({ tagName: "INPUT", type: "checkbox" }, noSelection)).toBe(false);
    expect(wanted({ tagName: "INPUT", type: "range" }, noSelection)).toBe(false);
    expect(wanted({ tagName: "DIV" }, noSelection)).toBe(false);
    expect(wanted(null, noSelection)).toBe(false);
  });

  test("without a press (the Menu key), selected text under the target keeps it; elsewhere or only whitespace does not", () => {
    const row = { tagName: "DIV" };
    expect(wanted(row, selection("/Music/track.flac", true))).toBe(true);
    expect(wanted(row, selection("/Music/track.flac", false))).toBe(false);
    expect(wanted(row, selection("  ", true))).toBe(false);
    expect(wanted(row, selection("", true))).toBe(false);
  });

  test("a right-click counts the selection from before its press, not the word WebKit selects under it", () => {
    const time = { tagName: "SPAN" };
    // The deck's «0:00»: nothing was selected at the press, and by the contextmenu WebKit has selected the word.
    expect(wanted(time, selection("0:00", true), { at: 4999, selected: false })).toBe(false);
    // Text the user had selected, then right-clicked: Copy and Look Up stay.
    expect(wanted(time, selection("0:00", true), { at: 4999, selected: true })).toBe(true);
    // An old press says nothing about this menu (Windows fires on the release; the Menu key has no press).
    expect(wanted(time, selection("0:00", true), { at: 5000 - PRESS_WINDOW_MS, selected: false })).toBe(true);
    expect(wanted(time, noSelection, { at: 5000 - PRESS_WINDOW_MS, selected: true })).toBe(false);
  });
});
