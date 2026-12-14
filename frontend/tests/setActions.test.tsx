import { expect, mock, spyOn, test } from "bun:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import SetActions from "../src/components/SetActions";
import SetSplitActions from "../src/components/library/SetSplitActions";
import { SetRenameField } from "../src/components/ManageSetsList";
import * as buttonComponents from "../src/components/ui/button";
import { DropdownMenuEntries } from "../src/components/ui/dropdown-menu";
import * as dropdownComponents from "../src/components/ui/dropdown-menu";
import type { MenuEntry } from "../src/lib/menus/entries";
import { setMenuEntries, splitSetMenuEntries, splitSetTools, type SetMenuActions } from "../src/lib/menus/setMenu";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { ownsPlaybackKeys, releaseAudio, reportPlayback } from "../src/lib/player";
import type { MediaLike } from "../src/lib/media";

const noop = () => {};
const base: SetMenuActions = { exportAs: noop, exportRekordbox: noop, duplicate: noop, rename: noop, remove: noop };
const entries = setMenuEntries({ ...base, busy: true });

test("the «…» is a menu button", () => {
  const html = renderToString(<SetActions onNew={noop} onManage={noop} entries={entries} />);
  expect(html).toContain('aria-label="Ενέργειες set"');
  expect(html).toContain('aria-haspopup="menu"');
  expect(html).toContain('title="Ενέργειες set"');
  const withTip = renderToString(<SetActions onNew={noop} onManage={noop} entries={entries} tooltip />);
  expect(withTip).toContain('aria-label="Ενέργειες set"');
  expect(withTip).toContain('aria-haspopup="menu"');
  expect(withTip).toContain('data-tip="Ενέργειες set"');
  expect(withTip).not.toContain('title="Ενέργειες set"');
});

const dj = {
  ...base, autoSet: { disabled: false, run: noop }, improveOrder: { disabled: false, run: noop },
  gigPrep: { disabled: false, run: noop }, prep: noop,
};
const therapy = { ...base, gigPrep: dj.gigPrep };
const menuLabel = "Ενέργειες set";
const actionLabels = ["Αυτόματο set…", "Βελτίωση σειράς…", "Προετοιμασία gig…", "Εξαγωγή"];
const overflowLabels = ["Μετονομασία", "Δημιουργία αντιγράφου", ...actionLabels.slice(0, 3),
  "Γρήγορη προετοιμασία…", "Εξαγωγή", "Διαγραφή set…"];
const buttonsIn = (html: string) => html.match(/<button\b[^>]*>.*?<\/button>/g) ?? [];
const menuItemsIn = (html: string) => html.match(/<div role="menuitem"[^>]*>.*?<\/div>/g) ?? [];
const textOf = (html: string) => html.replace(/<[^>]+>/g, "");

function renderSplit(actions: Parameters<typeof splitSetMenuEntries>[0],
  slots: { selector?: ReactNode; stats?: ReactNode; toggles?: ReactNode } = {}) {
  return renderToStaticMarkup(<SetSplitActions selector={null}
    tools={splitSetTools(actions)} menu={splitSetMenuEntries(actions)} {...slots} />);
}

test("the split shows captioned ghost tools at the pane breakpoints for each profile", () => {
  const from48 = ["48rem", "hidden @min-[48rem]/set-rows:inline-flex"] as const;
  const from60 = ["60rem", "hidden @min-[60rem]/set-rows:inline-flex"] as const;
  for (const [actions, labels, breakpoints] of [
    [dj, actionLabels, [from48, from48, from60, from60]],
    [therapy, actionLabels.slice(2), [from48, from48]],
  ] as const) {
    const tools = splitSetTools(actions);
    expect(tools.map(({ from }) => from)).toEqual(breakpoints.map(([from]) => from));
    const buttons = buttonsIn(renderSplit(actions));
    const captioned = buttons.filter(button => button.includes('data-size="sm"'));
    expect(captioned.map(textOf)).toEqual([...labels]);
    for (const [index, button] of captioned.entries()) {
      expect(button).toContain('data-variant="ghost"');
      expect(button).toContain(breakpoints[index][1]);
      expect(button).toMatch(/<svg[^>]*stroke-width="1\.5"[^>]*class="size-\[18px\]"/);
      expect(button).toContain("focus-visible:ring-cm-cyan/60");
      expect(button).not.toContain('disabled=""');
      expect(button).not.toContain("size-7");
    }
    const exportButton = captioned.at(-1)!;
    expect(exportButton).toContain('aria-haspopup="menu"');
    expect(exportButton).toContain("tabler-icon-chevron-down");
    const overflow = buttons.filter(button => button.includes(`aria-label="${menuLabel}"`));
    expect(overflow).toHaveLength(1);
    expect(textOf(overflow[0])).toBe("…");
    expect(overflow[0]).toContain('data-size="icon-sm"');
    expect(overflow[0]).toContain('aria-haspopup="menu"');
    expect(overflow[0]).toContain(`data-tip="${menuLabel}"`);
    expect(overflow[0].split("><")[0]).not.toMatch(/data-tour|\bhidden\b|size-7/);
    expect(buttons).toHaveLength(labels.length + 1);
  }
  expect(setMenuEntries(dj).some(entry => "label" in entry && entry.label === "Αυτόματο set…")).toBe(false);
});

test("the overflow lists every offered action in words, and the export button opens the formats", () => {
  // Render the content in place since an SSR render skips portals.
  const content = spyOn(dropdownComponents, "DropdownMenuContent").mockImplementation(({ children, onCloseAutoFocus }) => (
    <section data-test-menu={onCloseAutoFocus ? "overflow" : "formats"}>
      <DropdownMenuPrimitive.Content forceMount>{children}</DropdownMenuPrimitive.Content>
    </section>
  ));
  const items = (html: string, menu: string) => menuItemsIn(html.split(`data-test-menu="${menu}">`)[1].split("</section>")[0]);
  try {
    for (const [actions, labels, groups] of [
      [dj, overflowLabels, [2, 4, 7]],
      [therapy, overflowLabels.filter(label => ![...actionLabels.slice(0, 2), "Γρήγορη προετοιμασία…"].includes(label)), [2, 4]],
    ] as const) {
      const html = renderSplit(actions);
      const overflow = items(html, "overflow");
      expect(overflow.map(textOf)).toEqual(labels);
      expect(overflow).toHaveLength(labels.length);
      expect(overflow.at(-1)).toContain("text-cm-rose");
      expect(overflow.at(-1)).toContain('data-danger="true"');
      expect(overflow.find(item => textOf(item) === "Εξαγωγή")).toContain('aria-haspopup="menu"');
      expect(html).not.toMatch(/Νέο set|Διαχείριση sets|Σήμανση set ως παιγμένο/);
      let labelCount = 0;
      expect(splitSetMenuEntries(actions).flatMap(entry => {
        if (entry.type === "separator") return [labelCount];
        labelCount++;
        return [];
      })).toEqual([...groups]);
      expect(items(html, "formats").map(textOf)).toEqual([
        "M3U", "CSV", "Markdown", "JSON (metadata συλλογής)", "Rekordbox (XML)", "Rekordbox (XML), όλα τα sets",
      ]);
    }
  } finally {
    content.mockRestore();
  }
});

test("the split keeps the overflow available while actions wait for a load or save", () => {
  const save = { ...dj, busy: true, improveOrder: { disabled: true, run: noop } };
  const load = { ...save, gigPrep: { disabled: true, run: noop } };
  const enabled = (actions: typeof save) => buttonsIn(renderSplit(actions))
    .filter(button => !button.includes('disabled=""')).map(textOf);
  expect(enabled(save)).toEqual(["Αυτόματο set…", "Προετοιμασία gig…", "…"]);
  expect(enabled(load)).toEqual(["Αυτόματο set…", "…"]);
  const menu = splitSetMenuEntries(load);
  expect(menu.filter(entry => "label" in entry && "disabled" in entry && entry.disabled).map(entry => "label" in entry && entry.label))
    .toEqual(overflowLabels.filter(label => label !== "Αυτόματο set…"));
  const noActiveSet = splitSetMenuEntries({ ...load, prep: undefined });
  expect(noActiveSet.some(entry => "label" in entry && entry.label === "Γρήγορη προετοιμασία…")).toBe(false);
});

test("the head keeps the selector and toggles above the clipped readings and tools", () => {
  const html = renderSplit(dj, { selector: <button>Ενεργό set</button>, stats: <span data-test-stats />,
    toggles: <button>Crates</button> });
  expect(html).toMatch(/data-set-split-actions[^>]*min-w-40 flex-1[^>]*><button>Ενεργό set<\/button><\/div><div data-set-split-actions[^>]*><button>Crates<\/button><\/div><\/div>/);
  expect(html).toMatch(/<div class="min-w-0 h-5 overflow-hidden"><span data-test-stats="true"><\/span><\/div><div data-set-split-actions[^>]*><button/);
  expect(renderSplit(dj)).not.toContain("h-5 overflow-hidden");
});

test("Space belongs to the head buttons and activates a tool without toggling a loaded deck", () => {
  const run = mock();
  let clickTool: (() => void) | undefined;
  const Button = buttonComponents.Button;
  const buttons = spyOn(buttonComponents, "Button").mockImplementation(props => {
    if (props.onClick && Array.isArray(props.children) && props.children.includes("Αυτόματο set…")) {
      clickTool = () => props.onClick!({} as never);
    }
    return Button(props);
  });
  const media = { paused: false, pause: mock(), play: mock() } as unknown as MediaLike;
  reportPlayback(media, { trackId: 7, playing: true, status: "", primary: true, deck: "A" });
  try {
    const html = renderSplit({ ...dj, autoSet: { disabled: false, run } }, {
      selector: <button>Ενεργό set</button>, toggles: <button>Crates</button>,
    });
    const grouped = Array.from(html.matchAll(/<div data-set-split-actions[^>]*>(.*?)<\/div>/g),
      group => buttonsIn(group[1]).map(textOf));
    expect(grouped).toEqual([["Ενεργό set"], ["Crates"], [...actionLabels, "…"]]);
    expect(ownsPlaybackKeys(media, true)).toBe(true);
    for (const label of grouped.flat()) {
      const target = {
        tagName: "BUTTON",
        closest(selector: string) { return selector === "[data-set-split-actions] button" ? this : null; },
      } as unknown as EventTarget;
      expect(suppressPlaybackShortcut(target, "Space")).toBe(true);
      expect(suppressPlaybackShortcut(target, "Digit1")).toBe(false);
      // Model the deck's capture check followed by the button's default Space activation.
      const space = new Event("keydown", { cancelable: true });
      if (!suppressPlaybackShortcut(target, "Space") && ownsPlaybackKeys(media, true)) {
        space.preventDefault();
        if (media.paused) void media.play();
        else media.pause();
      }
      if (!space.defaultPrevented && label === "Αυτόματο set…") clickTool!();
    }
    expect(run).toHaveBeenCalledTimes(1);
    expect(media.pause).not.toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
  } finally {
    buttons.mockRestore();
    releaseAudio(media);
  }
});

test("the inline rename waits for the overflow menu to release focus", () => {
  const rename = mock(() => renderToStaticMarkup(<SetRenameField set={{ id: 1, title: "Δοκιμή" }}
    onClose={noop} onRenamed={noop} />));
  let onClose: ((event: Event) => void) | undefined;
  let selectRename: (() => void) | undefined;
  const content = spyOn(dropdownComponents, "DropdownMenuContent").mockImplementation(({ children, onCloseAutoFocus }) => {
    if (onCloseAutoFocus && isValidElement<{ entries: MenuEntry[] }>(children)) {
      onClose = onCloseAutoFocus;
      const item = children.props.entries.find(entry => entry.type === "item" && entry.label === "Μετονομασία");
      if (item?.type === "item") selectRename = item.onSelect;
    }
    return null;
  });
  try {
    renderSplit({ ...dj, rename });
    onClose!(new Event("close", { cancelable: true }));
    expect(rename).not.toHaveBeenCalled();
    selectRename!();
    expect(rename).not.toHaveBeenCalled();
    const event = new Event("close", { cancelable: true });
    onClose!(event);
    expect(event.defaultPrevented).toBe(true);
    expect(rename.mock.results[0].value).toContain('aria-label="Νέο όνομα set"');
    onClose!(new Event("close", { cancelable: true }));
    expect(rename).toHaveBeenCalledTimes(1);
  } finally {
    content.mockRestore();
  }
});

test("its menu renders the set's entries: export, rename, copy and delete wait while no set is loaded", () => {
  // The app's content portals to <body>, which a server render skips: render the entries in place.
  const html = renderToStaticMarkup(
    <DropdownMenuPrimitive.Root open>
      <DropdownMenuPrimitive.Trigger />
      <DropdownMenuPrimitive.Content>
        <DropdownMenuEntries entries={[{ type: "item", label: "Νέο set", onSelect: noop }, ...entries]} />
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Root>,
  );
  const items = html.match(/<div role="menuitem"[^>]*>.*?<\/div>/g) ?? [];
  expect(items.map(item => item.replace(/<[^>]+>/g, ""))).toEqual(["Νέο set", "Εξαγωγή", "Μετονομασία…", "Δημιουργία αντιγράφου", "Διαγραφή set…"]);
  expect(items[0]).not.toContain("data-disabled");
  for (const item of items.slice(1)) expect(item).toContain("data-disabled");
  expect(items[4]).toContain("text-cm-rose");
});
