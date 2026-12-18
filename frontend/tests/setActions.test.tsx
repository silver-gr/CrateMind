import { expect, mock, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import SetActions from "../src/components/SetActions";
import SetSplitActions from "../src/components/library/SetSplitActions";
import * as buttonComponents from "../src/components/ui/button";
import { DropdownMenuEntries } from "../src/components/ui/dropdown-menu";
import * as dropdownComponents from "../src/components/ui/dropdown-menu";
import { setMenuEntries, splitSetTools, type SetMenuActions } from "../src/lib/menus/setMenu";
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
const toolNames = ["Αυτόματο set", "Βελτίωση σειράς", "Προετοιμασία gig", "Γρήγορη προετοιμασία", "Εξαγωγή"];
const buttonsIn = (html: string) => html.match(/<button\b[^>]*>.*?<\/button>/g) ?? [];
const menuItemsIn = (html: string) => html.match(/<div role="menuitem"[^>]*>.*?<\/div>/g) ?? [];
const textOf = (html: string) => html.replace(/<[^>]+>/g, "");
const nameOf = (button: string) => /aria-label="([^"]+)"/.exec(button)?.[1] ?? textOf(button);

function renderSplit(actions: Parameters<typeof splitSetTools>[0], slots: { selector?: ReactNode; toggles?: ReactNode } = {}) {
  return renderToStaticMarkup(<SetSplitActions selector={null} tools={splitSetTools(actions)} {...slots} />);
}

test("the split's tools are icons alone, each named by its tooltip, at every pane width (2026-12-18)", () => {
  for (const [actions, names] of [[dj, toolNames], [therapy, ["Προετοιμασία gig", "Εξαγωγή"]]] as const) {
    const buttons = buttonsIn(renderSplit(actions));
    expect(buttons.map(nameOf)).toEqual([...names]);
    for (const button of buttons) {
      expect(textOf(button)).toBe("");
      expect(button).toContain('data-size="icon-sm"');
      expect(button).toContain('data-variant="ghost"');
      expect(button).toContain(`data-tip="${nameOf(button)}"`);
      expect(button).toMatch(/<svg[^>]*class="size-\[18px\]"/);
      expect(button).not.toMatch(/disabled=""|@min-\[/);
    }
    expect(buttons.at(-1)).toContain('aria-haspopup="menu"');
  }
  // No «…» and no words: what the head does not show is on the set's row in the picker.
  expect(renderSplit(dj)).not.toMatch(/Ενέργειες set|Μετονομασία|αντιγράφου|Διαγραφή/);
  expect(setMenuEntries(dj).some(entry => "label" in entry && entry.label === "Αυτόματο set…")).toBe(false);
});

test("the export button opens the formats", () => {
  // Render the content in place since an SSR render skips portals.
  const content = spyOn(dropdownComponents, "DropdownMenuContent").mockImplementation(({ children }) => (
    <DropdownMenuPrimitive.Content forceMount>{children}</DropdownMenuPrimitive.Content>
  ));
  try {
    expect(menuItemsIn(renderSplit(dj)).map(textOf)).toEqual([
      "M3U", "CSV", "Markdown", "JSON (metadata συλλογής)", "Rekordbox (XML)", "Rekordbox (XML), όλα τα sets",
    ]);
  } finally {
    content.mockRestore();
  }
});

test("a tool that waits for a load or a save is disabled and keeps its name as a native title", () => {
  const save = { ...dj, busy: true, improveOrder: { disabled: true, run: noop } };
  const load = { ...save, gigPrep: { disabled: true, run: noop } };
  const enabled = (actions: typeof save) => buttonsIn(renderSplit(actions)).filter(button => !button.includes('disabled=""')).map(nameOf);
  expect(enabled(save)).toEqual(["Αυτόματο set", "Προετοιμασία gig"]);
  expect(enabled(load)).toEqual(["Αυτόματο set"]);
  expect(buttonsIn(renderSplit(load))[1]).toContain('title="Βελτίωση σειράς"');
  expect(splitSetTools({ ...load, prep: undefined }).map(tool => tool.label)).not.toContain("Γρήγορη προετοιμασία…");
});

test("the head is one row: the picker, the drawers, a hairline, the tools", () => {
  const html = renderSplit(dj, { selector: <button>Ενεργό set</button>, toggles: <button>Crates</button> });
  expect(html).toMatch(/^<div class="flex min-w-0 items-center gap-2"><div data-set-split-actions[^>]*min-w-40 flex-1[^>]*><button>Ενεργό set<\/button><\/div><div data-set-split-actions[^>]*><button>Crates<\/button><\/div><span aria-hidden="true" class="h-5 w-px[^>]*><\/span><div data-set-split-actions/);
  expect(renderSplit(dj)).not.toContain("w-px");
});

test("Space belongs to the head buttons and activates a tool without toggling a loaded deck", () => {
  const run = mock();
  let clickTool: (() => void) | undefined;
  const Button = buttonComponents.Button;
  const buttons = spyOn(buttonComponents, "Button").mockImplementation(props => {
    if (props.onClick && props["aria-label"] === "Αυτόματο set") {
      // The tooltip round the button closes on the same click, through the window's timers.
      clickTool = () => {
        const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
        Object.defineProperty(globalThis, "window", { configurable: true, value: { clearTimeout: noop } });
        try { props.onClick!({} as never); } finally {
          if (saved) Object.defineProperty(globalThis, "window", saved); else Reflect.deleteProperty(globalThis, "window");
        }
      };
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
      group => buttonsIn(group[1]).map(nameOf));
    expect(grouped).toEqual([["Ενεργό set"], ["Crates"], toolNames]);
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
      if (!space.defaultPrevented && label === "Αυτόματο set") clickTool!();
    }
    expect(run).toHaveBeenCalledTimes(1);
    expect(media.pause).not.toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
  } finally {
    buttons.mockRestore();
    releaseAudio(media);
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
