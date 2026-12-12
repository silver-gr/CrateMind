import { expect, mock, spyOn, test } from "bun:test";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import SetActions from "../src/components/SetActions";
import SetSplitActions from "../src/components/library/SetSplitActions";
import { SetRenameField } from "../src/components/ManageSetsList";
import * as buttonComponents from "../src/components/ui/button";
import { DropdownMenuEntries } from "../src/components/ui/dropdown-menu";
import { tidy } from "../src/lib/menus/entries";
import { setMenuEntries, splitSetMenuEntries, type SetMenuActions } from "../src/lib/menus/setMenu";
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

const split = {
  ...base, create: noop, inlineRename: true, autoSet: { disabled: false, run: noop },
  improveOrder: { disabled: false, run: noop }, gigPrep: { disabled: false, run: noop }, prep: noop,
};
const splitButtons = (actions: Parameters<typeof splitSetMenuEntries>[0]) =>
  renderToStaticMarkup(<SetSplitActions entries={splitSetMenuEntries(actions)} selector={null} />).match(/<button\b[^>]*>.*?<\/button>/g) ?? [];

test("the split's DJ actions have nine named 28 px ghost buttons and the context menu has the same actions", () => {
  const labels = ["Νέο set", "Μετονομασία", "Δημιουργία αντιγράφου", "Αυτόματο set…", "Βελτίωση σειράς…",
    "Προετοιμασία gig…", "Γρήγορη προετοιμασία…", "Εξαγωγή", "Διαγραφή set…"];
  const buttons = splitButtons(split);
  expect(buttons.map(button => button.match(/aria-label="([^"]+)"/)?.[1])).toEqual(labels);
  expect(tidy(splitSetMenuEntries(split)).map(entry => "label" in entry ? entry.label : entry.type))
    .toEqual([...labels.slice(0, 3), "separator", ...labels.slice(3, 5), "separator", ...labels.slice(5, 8), "separator", labels[8]]);
  for (const [i, button] of buttons.entries()) {
    expect(button).toContain(`data-tip="${labels[i]}"`);
    expect(button).toMatch(/<svg[^>]*stroke-width="1\.5"[^>]*class="size-\[18px\]"/);
    expect(button).toContain('data-variant="ghost"');
    expect(button).toContain("size-7");
    expect(button).toContain("focus-visible:ring-cm-cyan/60");
    expect(button).not.toContain('disabled=""');
  }
  expect(buttons.filter(button => button.includes('aria-haspopup="menu"'))).toEqual([buttons[7]]);
  expect(buttons[8]).toContain("hover:text-cm-rose");
  expect(setMenuEntries(split).some(entry => "label" in entry && entry.label === "Αυτόματο set…")).toBe(false);
  expect(buttons.join()).not.toMatch(/Διαχείριση sets|Σήμανση set ως παιγμένο/);
});

test("the split keeps create and gig prep available during a save, and quick prep in place while loading", () => {
  const improveOrder = { disabled: true, run: noop };
  const saving = splitButtons({ ...split, busy: true, improveOrder });
  expect(saving.filter(button => !button.includes('disabled=""')).map(button => button.match(/aria-label="([^"]+)"/)?.[1]))
    .toEqual(["Νέο set", "Αυτόματο set…", "Προετοιμασία gig…"]);
  const loading = splitButtons({ ...split, busy: true, improveOrder, gigPrep: { disabled: true, run: noop } });
  expect(loading).toHaveLength(9);
  expect(loading[6]).toContain("Γρήγορη προετοιμασία…");
  expect(loading.filter(button => !button.includes('disabled=""')).map(button => button.match(/aria-label="([^"]+)"/)?.[1]))
    .toEqual(["Νέο set", "Αυτόματο set…"]);

  const therapyActions = { ...split, prep: undefined, autoSet: undefined, improveOrder: undefined };
  const therapy = splitButtons(therapyActions);
  expect(therapy).toHaveLength(6);
  expect(therapy.join()).not.toMatch(/Αυτόματο set…|Βελτίωση σειράς…|Γρήγορη προετοιμασία…/);
  for (const button of therapy) expect(button).not.toContain('disabled=""');
  const empty = splitButtons({ ...therapyActions, busy: true, gigPrep: { disabled: true, run: noop } });
  expect(empty).toHaveLength(6);
  expect(empty.join()).not.toContain("Γρήγορη προετοιμασία…");
  expect(empty[0]).not.toContain('disabled=""');
  for (const button of empty.slice(1)) expect(button).toContain('disabled=""');
});

test("the split puts readings between dividers after the planning actions, and drops a divider without readings", () => {
  const entries = splitSetMenuEntries(split);
  const render = (stats?: React.ReactNode) => renderToStaticMarkup(<SetSplitActions entries={entries}
    selector={<span data-test-selector />} stats={stats} />);
  const slots = (html: string) => html.match(/data-test-selector|data-test-stats|aria-label="(?:Νέο set|Μετονομασία|Δημιουργία αντιγράφου|Αυτόματο set…|Βελτίωση σειράς…|Προετοιμασία gig…|Γρήγορη προετοιμασία…|Εξαγωγή|Διαγραφή set…)"|mx-1 h-5 w-px shrink-0 bg-cm-border/g);
  const divider = "mx-1 h-5 w-px shrink-0 bg-cm-border";
  expect(slots(render(<span data-test-stats />))).toEqual([
    "data-test-selector", 'aria-label="Νέο set"', 'aria-label="Μετονομασία"', 'aria-label="Δημιουργία αντιγράφου"',
    divider, 'aria-label="Αυτόματο set…"', 'aria-label="Βελτίωση σειράς…"',
    divider, "data-test-stats", divider, 'aria-label="Προετοιμασία gig…"', 'aria-label="Γρήγορη προετοιμασία…"',
    'aria-label="Εξαγωγή"', divider, 'aria-label="Διαγραφή set…"',
  ]);
  expect(slots(render())).toEqual([
    "data-test-selector", 'aria-label="Νέο set"', 'aria-label="Μετονομασία"', 'aria-label="Δημιουργία αντιγράφου"',
    divider, 'aria-label="Αυτόματο set…"', 'aria-label="Βελτίωση σειράς…"',
    divider, 'aria-label="Προετοιμασία gig…"', 'aria-label="Γρήγορη προετοιμασία…"', 'aria-label="Εξαγωγή"',
    divider, 'aria-label="Διαγραφή set…"',
  ]);
});

test("Space opens inline rename without toggling a loaded deck", () => {
  const set = { id: 1, title: "Δοκιμή" };
  let renameField = "";
  const rename = () => { renameField = renderToStaticMarkup(<SetRenameField set={set} onClose={noop} onRenamed={noop} />); };
  const clicks = new Map<string, () => void>();
  const Button = buttonComponents.Button;
  const buttons = spyOn(buttonComponents, "Button").mockImplementation(props => {
    if (props["aria-label"] && props.onClick) clicks.set(props["aria-label"], () => props.onClick!({} as never));
    return Button(props);
  });
  const media = { paused: false, pause: mock(), play: mock() } as unknown as MediaLike;
  reportPlayback(media, { trackId: 7, playing: true, status: "", primary: true, deck: "A" });
  try {
    const html = renderToStaticMarkup(<SetSplitActions entries={splitSetMenuEntries({ ...split, rename })} selector={null} />);
    expect(html).toContain("data-set-split-actions");
    const target = {
      tagName: "BUTTON",
      closest(selector: string) { return selector === "[data-set-split-actions] button" ? this : null; },
    } as unknown as EventTarget;

    // Model the deck's capture check followed by the native button's default Space activation.
    const space = new Event("keydown", { cancelable: true });
    expect(ownsPlaybackKeys(media, true)).toBe(true);
    if (!suppressPlaybackShortcut(target, "Space") && ownsPlaybackKeys(media, true)) {
      space.preventDefault();
      if (media.paused) void media.play();
      else media.pause();
    }
    const windowState = Object.getOwnPropertyDescriptor(globalThis, "window");
    try {
      Object.defineProperty(globalThis, "window", { configurable: true, value: { clearTimeout } });
      if (!space.defaultPrevented) clicks.get("Μετονομασία")!();
    } finally {
      if (windowState) Object.defineProperty(globalThis, "window", windowState);
      else Reflect.deleteProperty(globalThis, "window");
    }
    expect(renameField).toContain('aria-label="Νέο όνομα set"');
    expect(media.pause).not.toHaveBeenCalled();
    expect(media.play).not.toHaveBeenCalled();
    expect(suppressPlaybackShortcut(target, "Digit1")).toBe(false);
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
