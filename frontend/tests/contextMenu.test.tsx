import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import { ActionContextMenu, MenuEntries, SELECT_GAP_MS, once } from "../src/components/ui/context-menu";
import { Copy, Info, Lock, Play, Trash2 } from "../src/lib/icons";
import type { MenuEntry } from "../src/lib/menus/entries";

const noop = () => {};

/** An open menu rendered in place (the app's content portals to <body>, which a server render skips). */
function openMenu(entries: MenuEntry[]) {
  return renderToStaticMarkup(
    <ContextMenuPrimitive.Root open>
      <ContextMenuPrimitive.Trigger />
      <ContextMenuPrimitive.Content>
        <MenuEntries entries={entries} />
      </ContextMenuPrimitive.Content>
    </ContextMenuPrimitive.Root>,
  );
}

/** The opening tag of the element that holds `text`. */
function tagOf(html: string, text: string): string {
  const at = html.indexOf(text);
  expect(at).toBeGreaterThan(-1);
  let start = html.lastIndexOf('role="', at);
  start = html.lastIndexOf("<", start);
  return html.slice(start, html.indexOf(">", start) + 1);
}

const entries: MenuEntry[] = [
  { type: "label", label: "3 επιλεγμένα κομμάτια" },
  { type: "item", icon: Play, label: "Ακρόαση", onSelect: noop },
  { type: "item", label: "Φόρτωση στο Deck A", disabled: true, reason: "παίζει", onSelect: noop },
  { type: "separator" },
  { type: "sub", icon: Copy, label: "Αντιγραφή", entries: [{ type: "item", label: "Όνομα αρχείου", onSelect: noop }] },
  { type: "radio", label: "εγκεκριμένο", checked: true, shortcut: "A", onSelect: noop },
  { type: "radio", label: "απόφυγε", checked: false, shortcut: "X", onSelect: noop },
  { type: "check", label: "BPM", checked: true, onSelect: noop },
  { type: "separator" },
  { type: "item", icon: Trash2, label: "Αφαίρεση από το set", danger: true, onSelect: noop },
];

describe("MenuEntries", () => {
  const html = openMenu(entries);

  test("renders an accessible menu: menu, items, separators, a submenu trigger", () => {
    expect(html).toContain('role="menu"');
    expect(html.match(/role="menuitem"/g)).toHaveLength(4); // play, deck A, sub trigger, remove
    expect(html.match(/role="separator"/g)).toHaveLength(2);
    expect(tagOf(html, "Αντιγραφή")).toContain('aria-haspopup="menu"');
    // The submenu's items exist only once it opens.
    expect(html).not.toContain("Όνομα αρχείου");
  });

  test("a disabled item is aria-disabled and shows its reason, not a shortcut", () => {
    const deck = tagOf(html, "Φόρτωση στο Deck A");
    expect(deck).toContain('aria-disabled="true"');
    expect(deck).toContain("data-disabled");
    expect(html).toContain(">παίζει</span>");
  });

  test("a run of radios is one group with the checked one marked, and keys as shortcuts", () => {
    expect(html.match(/role="group"/g)).toHaveLength(1);
    expect(tagOf(html, "εγκεκριμένο")).toContain('role="menuitemradio"');
    expect(tagOf(html, "εγκεκριμένο")).toContain('aria-checked="true"');
    expect(tagOf(html, "απόφυγε")).toContain('aria-checked="false"');
    // A key is a small cap inside the row's <kbd>, as in the tooltips (the owner, 2026-12-28).
    expect(html).toMatch(/<kbd[^>]*><span data-menu-keys="A"[^>]*><span data-menu-key=""[^>]*>A<\/span><\/span><\/kbd>/);
    expect(html).toMatch(/<kbd[^>]*><span data-menu-keys="X"[^>]*><span data-menu-key=""[^>]*>X<\/span><\/span><\/kbd>/);
    expect(tagOf(html, ">BPM<")).toContain('role="menuitemcheckbox"');
  });

  test("labels line up: rows without an icon are inset to the icon column, the destructive row is rose", () => {
    expect(tagOf(html, "Φόρτωση στο Deck A")).toContain("pl-8");
    expect(tagOf(html, "Ακρόαση")).not.toContain("pl-8");
    expect(tagOf(html, "Αφαίρεση από το set")).toContain("text-cm-rose");
    expect(tagOf(html, "Αφαίρεση από το set")).toContain("data-danger");
  });

  test("without icons or marks nothing is inset", () => {
    const plain = openMenu([{ type: "item", label: "Μισό BPM (×½)", onSelect: noop }]);
    expect(tagOf(plain, "Μισό BPM")).not.toContain("pl-8");
  });
});

describe("ActionContextMenu", () => {
  test("renders the list itself as the trigger, closed, and the list alone without a menu", () => {
    const menu = { entries: () => entries };
    const html = renderToStaticMarkup(
      <ActionContextMenu menu={menu} rowSelector="[data-row]" pick={() => 1}>
        <div id="list"><div data-row="1">Κομμάτι</div></div>
      </ActionContextMenu>,
    );
    expect(html).toMatch(/^<div id="list" data-state="closed"/);
    expect(html).not.toContain('role="menu"');
    const bare = renderToStaticMarkup(
      <ActionContextMenu menu={undefined} pick={() => 1}><div id="list" /></ActionContextMenu>,
    );
    expect(bare).toBe('<div id="list"></div>');
  });
});

describe("one click, one action", () => {
  test("a second select inside the menu's close is dropped; a later one acts", () => {
    let count = 0;
    const act = () => { count += 1; };
    const t0 = performance.now() + 10_000; // clear of any select another test made
    once(act, t0);
    once(act, t0 + 2);                     // the click that follows a pointer-up select, in the same moment
    once(act, t0 + SELECT_GAP_MS - 1);
    expect(count).toBe(1);
    once(act, t0 + SELECT_GAP_MS);         // a new opening of a menu
    expect(count).toBe(2);
  });

  test("the entry keeps itself as `this`, as a direct call gave it", () => {
    const source = Bun.file(new URL("../src/components/ui/context-menu.tsx", import.meta.url));
    return source.text().then(text => {
      expect(text).not.toMatch(/select\((entry|radio|button)\.onSelect\)/);
      expect(text.match(/select\(\(\) => (entry|radio|button)\.onSelect\(\)\)/g)).toHaveLength(4);
      expect(text).toContain("once(() => withDialogOpener(opener?.() ?? null, action))");
      // Every select of a rendered entry goes through the guard.
      expect(text).not.toMatch(/onSelect=\{\(\) => (entry|radio|button)\.onSelect\(\)\}/);
    });
  });
});

describe("a check entry with an icon", () => {
  test("shows the icon in the icon column and its mark at the row's right end", () => {
    const html = openMenu([
      { type: "check", icon: Lock, label: "Key lock", checked: true, onSelect: noop },
      { type: "check", label: "Χωρίς εικονίδιο", checked: true, onSelect: noop },
    ]);
    const lock = tagOf(html, "Key lock");
    expect(lock).toContain('role="menuitemcheckbox"');
    expect(lock).toContain("pr-8");
    expect(lock).not.toContain("pl-8");
    expect(html).toContain('data-menu-mark="end"');
    // Without an icon the mark stays in the icon column, as before.
    const plain = tagOf(html, "Χωρίς εικονίδιο");
    expect(plain).toContain("pl-8");
    expect(html.match(/data-menu-mark="end"/g)).toHaveLength(1);
  });
});

describe("a row of buttons", () => {
  const html = openMenu([
    { type: "row", buttons: [
      { icon: Play, label: "Αναπαραγωγή", onSelect: noop },
      { face: "→ A", deck: "A", label: "Φόρτωση στο Deck A", disabled: true, reason: "παίζει", onSelect: noop },
      { face: "→ B", deck: "B", label: "Φόρτωση στο Deck B", onSelect: noop },
      { icon: Info, label: "Πληροφορίες & προφίλ", onSelect: noop },
    ] },
    { type: "item", label: "Ανάλυση", onSelect: noop },
  ]);

  test("every button is a menu item with its own name, and lights in its deck's colour", () => {
    expect(html.match(/role="menuitem"/g)).toHaveLength(5);
    expect(tagOf(html, 'aria-label="Αναπαραγωγή"')).toContain("data-[highlighted]:bg-cm-cyan");
    expect(tagOf(html, ">→ A<")).toContain("data-[highlighted]:bg-cm-deck-a");
    expect(tagOf(html, ">→ B<")).toContain("data-[highlighted]:bg-cm-deck-b");
    expect(html).toContain('aria-label="Πληροφορίες &amp; προφίλ"');
  });

  test("the tooltip names the button, and says why a disabled one cannot act", () => {
    expect(html).toContain('data-tip="Φόρτωση στο Deck A: παίζει"');
    expect(html).toContain('data-tip="Φόρτωση στο Deck B"');
    expect(tagOf(html, ">→ A<")).toContain('aria-disabled="true"');
  });

  test("its icons do not inset the entries under it", () => {
    expect(tagOf(html, "Ανάλυση")).not.toContain("pl-8");
  });
});
