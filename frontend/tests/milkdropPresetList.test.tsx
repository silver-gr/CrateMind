import { expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { BackgroundMilkdropControls } from "../src/components/layout/AppearanceControls";
import {
  MilkdropFavouritesOnlyButton, MilkdropPresetListView, MilkdropPresetOrderButton, MilkdropPresetPlaybackButtons,
} from "../src/components/visuals/MilkdropPresetList";
import { api } from "../src/lib/api";
import { applyRemotePrefs, getPref, getPrefs, setPref } from "../src/lib/prefs";
import {
  announceMilkdropFolder, confirmedMilkdropFavourites, milkdropFavourites, onMilkdropPick, onMilkdropStep, setMilkdropFavourites,
  setMilkdropListed, setMilkdropRemote, stepMilkdropTarget, useMilkdropFavourites, useMilkdropTarget,
} from "../src/lib/projectm";

type Props = ComponentProps<typeof MilkdropPresetListView>;
const noop = () => {};
const flat = { names: ["Άνοιξη.milk", "Beat.milk"], categories: new Map<string, string>() };
const render = (over: Partial<Props> = {}) => renderToString(<MilkdropPresetListView
  read={{ state: "ready", catalog: flat }} favourites={new Set(["Άνοιξη.milk", "Gone.milk"])} current="Άνοιξη.milk"
  onPick={noop} onSettings={noop} onClose={noop} {...over} />);

test("a static render draws named star and play buttons, the lit row and its accessible tree position", () => {
  const html = render();
  expect(html).toContain('role="tree" aria-label="Presets MilkDrop"');
  expect(html).toMatch(/aria-level="1" aria-setsize="2" aria-posinset="1" aria-current="true"[^>]+bg-cm-chartreuse\/10/);
  expect(html).toMatch(/title="Άνοιξη.milk" aria-label="Αναπαραγωγή Άνοιξη"[^>]+text-cm-chartreuse[^>]*>.*?fill-current/);
  expect(html).toMatch(/aria-label="Αγαπημένο · Άνοιξη"[^>]+aria-pressed="true"[^>]+text-cm-amber/);
  expect(html).toMatch(/aria-label="Αγαπημένο · Beat"[^>]+aria-pressed="false"/);
  expect(html).toContain('aria-label="Κλείσιμο λίστας presets"');
  expect(html).toContain('aria-label="Αναζήτηση presets"');
  expect(html).toContain("2 · 1 αγαπημένο");
  expect(html).toMatch(/role="status"[^>]*>2 presets</);
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain('data-state="open"');
});

test("the first viewport renders a fixed-height slice and closed groups have accessible counts and expansion state", () => {
  const names = Array.from({ length: 10_184 }, (_, i) => `Demo ${i}.milk`);
  const html = render({ read: { state: "ready", catalog: { names, categories: new Map() } } });
  expect(html).toContain("10.184 · 0 αγαπημένα");
  expect(html).toContain("height:28px");
  expect(html).toContain('aria-label="Αναπαραγωγή Demo 0"');
  expect(html).not.toContain('aria-label="Αναπαραγωγή Demo 10183"');
  const grouped = render({ read: { state: "ready", catalog: { ...flat, categories: new Map([["Άνοιξη.milk", "Dancer/Aurora"]]) } } });
  expect(grouped).toMatch(/aria-level="1" aria-setsize="2" aria-posinset="1" aria-expanded="false"/);
  expect(grouped).toContain(">Dancer<");
  expect(grouped).toContain(">Χωρίς κατηγορία<");
  expect(grouped).not.toContain("Οι κατηγορίες εμφανίζονται");
});

test("loading, backend failure, empty folder, the category hint and an empty favourites filter have Greek states", () => {
  expect(render({ read: { state: "loading" } })).toContain("Φόρτωση presets…");
  expect(render({ read: { state: "error", message: "Ο φάκελος των presets είναι σύνδεσμος." } })).toContain("Ο φάκελος των presets είναι σύνδεσμος.");
  const empty = render({ read: { state: "ready", catalog: { names: [], categories: new Map() } } });
  expect(empty).toContain("Δεν υπάρχουν presets ακόμη.");
  expect(empty).toContain("Ρυθμίσεις MilkDrop");
  expect(render()).toContain("Οι κατηγορίες εμφανίζονται αν κατεβάσεις ξανά τα πακέτα στις Ρυθμίσεις· τα αρχεία που έχεις μένουν ως έχουν.");
  const before = getPref("visualsMilkdropFavouritesOnly");
  try {
    setPref("visualsMilkdropFavouritesOnly", true);
    const filtered = render({ favourites: new Set(["Gone.milk"]) });
    expect(filtered).toContain("Κανένα αγαπημένο");
    expect(filtered).toMatch(/aria-label="Μόνο αγαπημένα" aria-pressed="true"/);
    expect(filtered).not.toMatch(/aria-label="Μόνο αγαπημένα"[^>]*disabled/);
  } finally { setPref("visualsMilkdropFavouritesOnly", before); }
});

test("the popup explains the destination, labels its starting preset and disables both steps with no target", () => {
  const html = render({
    current: null, starting: "Beat.milk", onClose: undefined,
    popup: { where: "Το MilkDrop δεν παίζει τώρα. Το preset που διαλέγεις θα ξεκινήσει πρώτο.", canStep: false, onStep: noop },
  });
  expect(html).toContain("Το MilkDrop δεν παίζει τώρα.");
  expect(html).toContain('aria-label="Επιλογή Beat · Ξεκινά από εδώ"');
  expect(html).not.toContain("aria-current");
  for (const step of ["Προηγούμενο preset", "Επόμενο preset"]) {
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*aria-label="${step}"`));
  }
  expect(html).toContain('aria-label="Αυτόματη αλλαγή"');
});

test("the title-bar page follows the window button, remembers its page, and uses the popup target contract", () => {
  const source = readFileSync(new URL("../src/components/layout/AppearanceControls.tsx", import.meta.url), "utf8");
  expect(source.lastIndexOf("data-background-presets")).toBeGreaterThan(source.indexOf("openVisualsWindowOrNotify();"));
  for (const snippet of ["backgroundPage = next", "useMilkdropTarget()", 'pickMilkdrop(name) === "none"', "onStep: stepMilkdropTarget",
    "Στο ξεχωριστό παράθυρο", "Στο φόντο", "Πίσω στην επιλογή φόντου", "440px", "560px"]) expect(source).toContain(snippet);
  expect(source).toMatch(/data-background-presets[\s\S]*?<\/Button>\s*\{open && <BackgroundMilkdropControls \/>\}/);
});

type ButtonProps = Pick<ComponentProps<"button">, "aria-label" | "aria-pressed" | "children" | "className" | "disabled" | "title">
  & { onClick?(): void };
type ProbeProps = ButtonProps & Partial<ComponentProps<typeof MilkdropPresetPlaybackButtons> & ComponentProps<typeof MilkdropFavouritesOnlyButton>>;

function elements(node: ReactNode): ReactElement<ProbeProps>[] {
  return Children.toArray(node).flatMap(child => isValidElement<ProbeProps>(child)
    ? [child, ...elements(child.props.children)] : []);
}

/** Mount the popup's state and read the native buttons before the surrounding menu and list DOM. */
async function withPresetButtons(run: (controls: {
  showList(): Promise<void>;
  showQuickRow(): Promise<void>;
  buttons(): ReactElement<ButtonProps>[];
  button(label: string): ReactElement<ButtonProps>;
  click(label: string): Promise<void>;
}) => Promise<void>) {
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  let buttons: ReactElement<ButtonProps>[] = [];

  function Capture({ tree }: { tree: ReactNode }) {
    const controls = elements(tree);
    const playback = controls.find(node => node.type === MilkdropPresetPlaybackButtons);
    const filter = controls.find(node => node.type === MilkdropFavouritesOnlyButton);
    if (!playback || !filter) throw new Error("Missing MilkDrop preset controls");
    const orderButton = MilkdropPresetOrderButton();
    const playbackButtons = MilkdropPresetPlaybackButtons(playback.props as ComponentProps<typeof MilkdropPresetPlaybackButtons>);
    const filterButton = MilkdropFavouritesOnlyButton(filter.props as ComponentProps<typeof MilkdropFavouritesOnlyButton>);
    buttons = controls.flatMap(node => {
      if (node.type === MilkdropPresetOrderButton) return elements(orderButton);
      if (node === playback) return elements(playbackButtons);
      if (node === filter) return elements(filterButton);
      return [];
    }).filter(node => node.type === "button");
    return null;
  }

  function QuickProbe() {
    const row = BackgroundMilkdropControls();
    expect(row.props).toHaveProperty("data-background-milkdrop-controls");
    return <Capture tree={row} />;
  }

  function ListProbe() {
    const target = useMilkdropTarget();
    return <Capture tree={MilkdropPresetListView({
      read: { state: "ready", catalog: flat }, favourites: useMilkdropFavourites(), current: null,
      onPick: noop, onSettings: noop,
      popup: { where: "Στο φόντο", canStep: target.kind !== "none", onStep: stepMilkdropTarget },
    })} />;
  }

  function button(label: string) {
    const match = buttons.find(node => node.props["aria-label"] === label);
    if (!match) throw new Error(`Missing preset button: ${label}`);
    return match;
  }

  const previousPrefs = {
    visualsMilkdropOrder: getPref("visualsMilkdropOrder"),
    visualsMilkdropAuto: getPref("visualsMilkdropAuto"),
    visualsMilkdropFavouritesOnly: getPref("visualsMilkdropFavouritesOnly"),
  };
  const previousFavourites = [...milkdropFavourites()];
  const previousConfirmed = confirmedMilkdropFavourites();
  try {
    applyRemotePrefs({ visualsMilkdropOrder: "random", visualsMilkdropAuto: true, visualsMilkdropFavouritesOnly: false });
    await run({
      showList: async () => { await act(async () => root.render(<ListProbe />)); },
      showQuickRow: async () => { await act(async () => root.render(<QuickProbe />)); },
      buttons: () => buttons,
      button,
      click: async label => {
        const { disabled, onClick } = button(label).props;
        expect(disabled).not.toBe(true);
        expect(onClick).toBeFunction();
        await act(async () => onClick?.());
      },
    });
  } finally {
    try { await act(async () => root.unmount()); }
    finally {
      applyRemotePrefs(previousPrefs);
      if (confirmedMilkdropFavourites() !== previousConfirmed) setMilkdropFavourites(previousConfirmed ?? []);
      setMilkdropFavourites(previousFavourites, "optimistic");
      setMilkdropListed(null);
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}

const random = "Σειρά presets: Τυχαία σειρά";
const folder = "Σειρά presets: Σειρά φακέλου";
const previous = "Προηγούμενο preset";
const next = "Επόμενο preset";
const auto = "Αυτόματη αλλαγή";
const favouritesOnly = "Μόνο αγαπημένα";

test("the five quick buttons route manual steps and share order, auto rotation and the amber filter with the list", async () => {
  const step = mock();
  const offPick = onMilkdropPick(noop);
  const offStep = onMilkdropStep(step);
  const overview = spyOn(api, "milkdrop").mockRejectedValue(new Error("Unexpected overview request"));
  const catalog = spyOn(api, "milkdropPresets").mockResolvedValue(flat);
  try {
    await withPresetButtons(async ({ showQuickRow, showList, buttons, button, click }) => {
      await act(async () => {
        setMilkdropListed(flat.names);
        setMilkdropFavourites([flat.names[0]], "optimistic");
      });
      await showQuickRow();
      expect(buttons().map(node => node.props["aria-label"])).toEqual([random, previous, auto, next, favouritesOnly]);
      expect(button(auto).props).toMatchObject({ title: "Παύση αυτόματης αλλαγής", "aria-pressed": true });
      expect(renderToString(button(auto))).toContain("tabler-icon-player-pause");

      await click(random);
      const beforeAuto = getPrefs();
      await click(auto);
      expect(getPrefs()).toEqual({ ...beforeAuto, visualsMilkdropAuto: false });
      await click(favouritesOnly);
      expect(step).not.toHaveBeenCalled();
      expect(button(auto).props).toMatchObject({ title: "Έναρξη αυτόματης αλλαγής", "aria-pressed": false });
      expect(renderToString(button(auto))).toContain("tabler-icon-player-play");
      const filter = renderToString(button(favouritesOnly));
      expect(filter).toContain("text-cm-amber");
      expect(filter).toMatch(/<svg[^>]*class="[^"]*tabler-icon-star[^"]*fill-current/);

      await click(previous);
      await click(next);
      expect(step.mock.calls).toEqual([[-1, undefined], [1, undefined]]);

      await showList();
      expect(button(folder)).toBeDefined();
      expect(button(auto).props["aria-pressed"]).toBe(false);
      expect(button(favouritesOnly).props["aria-pressed"]).toBe(true);
      await click(folder);
      await click(auto);
      await click(favouritesOnly);

      await showQuickRow();
      expect(button(random)).toBeDefined();
      expect(button(auto).props["aria-pressed"]).toBe(true);
      expect(button(favouritesOnly).props["aria-pressed"]).toBe(false);
      expect(overview).not.toHaveBeenCalled();
      expect(catalog).not.toHaveBeenCalled();
    });
  } finally {
    offStep();
    offPick();
    overview.mockRestore();
    catalog.mockRestore();
  }
});

test("the quick row disables steps without a target and can clear an empty favourites filter", async () => {
  const step = mock();
  const staleOverview = {
    folder: "fixture", count: flat.names.length, textures: 0, favourites: ["Gone.milk"], eligible_favourite_count: 0, job: null,
  };
  const overview = spyOn(api, "milkdrop").mockResolvedValue(staleOverview);
  const catalog = spyOn(api, "milkdropPresets").mockResolvedValue(flat);
  try {
    await withPresetButtons(async ({ showQuickRow, button, click }) => {
      await act(async () => {
        setMilkdropListed(null);
        setMilkdropFavourites([], "optimistic");
      });
      await showQuickRow();
      for (const label of [previous, next, favouritesOnly]) expect(button(label).props.disabled).toBe(true);
      expect(overview).toHaveBeenCalledTimes(1);
      await act(async () => setMilkdropRemote({ preset: flat.names[0], pick: noop, step }));
      await click(next);
      expect(step.mock.calls).toEqual([[1]]);
      expect(button(favouritesOnly).props.disabled).toBe(true);

      await act(async () => setPref("visualsMilkdropFavouritesOnly", true));
      expect(button(favouritesOnly).props).toMatchObject({ "aria-pressed": true, disabled: false });
      await click(favouritesOnly);
      expect(button(favouritesOnly).props).toMatchObject({ "aria-pressed": false, disabled: true });

      overview.mockResolvedValue({ ...staleOverview, eligible_favourite_count: 1 });
      await act(async () => announceMilkdropFolder());
      expect(button(favouritesOnly).props.disabled).toBe(false);
      expect(overview).toHaveBeenCalledTimes(2);

      const newNames = ["Other.milk"];
      overview.mockResolvedValue({ ...staleOverview, favourites: newNames });
      await act(async () => setMilkdropFavourites(newNames, "remote"));
      expect(button(favouritesOnly).props.disabled).toBe(true);
      expect(catalog).not.toHaveBeenCalled();
    });
  } finally {
    setMilkdropRemote(null);
    overview.mockRestore();
    catalog.mockRestore();
  }
});
