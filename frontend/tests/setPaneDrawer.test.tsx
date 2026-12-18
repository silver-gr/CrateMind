import { expect, mock, spyOn, test } from "bun:test";
import { act, type ComponentProps, type KeyboardEvent, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import LibraryCrates from "../src/components/library/LibraryCrates";
import SetPaneDrawer from "../src/components/library/SetPaneDrawer";
import { SetPaneToggle } from "../src/components/library/SetSplitActions";
import * as capabilities from "../src/lib/capabilities";
import { HistoryIcon } from "../src/lib/icons";
import { SET_PANE_DRAWERS, isPaneDrawerId, paneDrawerMode } from "../src/lib/librarySplit";

const noop = () => {};

test("the 336 px drawers leave 644 px at the default width and switch to overlay below 806 px", () => {
  for (const id of ["crates", "analysis"] as const) {
    const width = SET_PANE_DRAWERS[id].width;
    expect(width).toBe(336);
    expect(980 - Number(width)).toBe(644);
    expect(paneDrawerMode(980, width)).toBe("column");
    expect(paneDrawerMode(806, width)).toBe("column");
    expect(paneDrawerMode(805, width)).toBe("overlay");
  }
  expect(paneDrawerMode(1600, "fill")).toBe("overlay");
  for (const id of ["crates", "analysis", "artists", "history"]) expect(isPaneDrawerId(id)).toBe(true);
  for (const id of ["mix", "unknown", "toString", null]) expect(isPaneDrawerId(id)).toBe(false);
});

test("the history drawer always covers the list and has a labelled drawer", () => {
  const { width } = SET_PANE_DRAWERS.history;
  expect(SET_PANE_DRAWERS.history).toEqual({ title: "Ιστορικό", icon: HistoryIcon, width: "fill" });
  for (const listWidth of [470, 980, 1600]) expect(paneDrawerMode(listWidth, width)).toBe("overlay");
  const html = renderToStaticMarkup(
    <SetPaneDrawer id="history" open mode="overlay" onClose={noop}><p>Περιεχόμενο</p></SetPaneDrawer>,
  );
  expect(html).toContain('id="library-pane-history-drawer" aria-labelledby="library-pane-history-drawer-title"');
  expect(html).toContain('aria-label="Κλείσιμο: Ιστορικό"');
  expect("mix" in SET_PANE_DRAWERS).toBe(false);
});

test("the drawer is a labelled region linked to its toggle and keeps its closed body hidden", () => {
  const drawer = (open: boolean) => renderToStaticMarkup(
    <SetPaneDrawer id="analysis" open={open} mode="column" onClose={noop}><p>Περιεχόμενο</p></SetPaneDrawer>,
  );
  const html = drawer(true);
  expect(html).toMatch(/^<section [^>]*id="library-pane-analysis-drawer"[^>]*aria-labelledby="library-pane-analysis-drawer-title"[^>]*tabindex="-1"[^>]*style="width:336px"/);
  expect(html).toMatch(/<h2 id="library-pane-analysis-drawer-title"[^>]*>Ανάλυση set<\/h2>/);
  expect(html).not.toMatch(/<section[^>]*(role="dialog"|aria-modal|data-state| hidden)[^>]*>/);
  expect(html).toContain('aria-label="Κλείσιμο: Ανάλυση set"');
  expect(html).toContain('data-tip="Κλείσιμο (Esc)"');
  expect(drawer(false)).toMatch(/<section[^>]* hidden=""[^>]*>[\s\S]*?<p>Περιεχόμενο<\/p>/);

  const toggle = renderToStaticMarkup(<SetPaneToggle id="analysis" label="Ανάλυση" open={false} disabled onToggle={noop} />);
  expect(toggle).toContain('aria-controls="library-pane-analysis-drawer"');
  expect(toggle).toContain('aria-expanded="false"');
  expect(toggle).toContain('disabled=""');
  // An icon alone; disabled, its name is the native title.
  expect(toggle).toContain('data-size="icon-sm"');
  expect(toggle).toContain('title="Ανάλυση"');
  expect(toggle).not.toContain(">Ανάλυση<");
});

test("opening focuses the region, Escape clears search before closing, and outside Escape does neither", async () => {
  // Mount the drawer's hooks and exercise its handler with focus and containment probes. No browser is required.
  const focus = mock();
  const close = mock();
  const search = Object.assign(new EventTarget(), { value: "crate", matches: () => true });
  const input = mock();
  search.addEventListener("input", input);
  const section = { focus, contains: (target: unknown) => target === section || target === search };
  let keydown: (event: KeyboardEvent<HTMLElement>) => void;
  function Probe(props: ComponentProps<typeof SetPaneDrawer>) {
    const element = SetPaneDrawer(props);
    (element.props.ref as RefObject<unknown>).current = section;
    keydown = element.props.onKeyDown;
    return null;
  }
  const doc = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const globals = { document: doc, window: { document: doc, HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc,
  });
  const root = createRoot(container as unknown as Element);
  const render = (open: boolean, mode: "column" | "overlay" = "overlay") => act(async () => root.render(
    <Probe id="crates" open={open} mode={mode} onClose={close}>Crates</Probe>,
  ));
  function escape(target: unknown, defaultPrevented = false) {
    const preventDefault = mock();
    keydown({ key: "Escape", target, currentTarget: section, defaultPrevented, preventDefault } as unknown as KeyboardEvent<HTMLElement>);
    return preventDefault;
  }
  try {
    await render(false);
    expect(focus).not.toHaveBeenCalled();
    await render(true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    await render(true, "column");
    expect(focus).toHaveBeenCalledTimes(1);

    expect(escape({})).not.toHaveBeenCalled();
    expect(escape(section, true)).not.toHaveBeenCalled();
    expect(escape(search)).toHaveBeenCalledTimes(1);
    expect(search.value).toBe("");
    expect(input).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(escape(search)).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    await render(false);
    expect(escape(section)).not.toHaveBeenCalled();
    await render(true);
    expect(focus).toHaveBeenCalledTimes(2);
  } finally {
    try { await act(async () => root.unmount()); }
    finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});

test("bare crates keep the import row and the old tab keeps its heading", () => {
  const caps = spyOn(capabilities, "useCapabilities").mockReturnValue({
    analysis: false, identity: false, artist_enrichment: false, backup_import: false, complete_backup: false,
  });
  try {
    const crates = (bare: boolean) => renderToStaticMarkup(
      <LibraryCrates bare={bare} active={false} revision={0} canSave={false} onOpen={noop} onSave={noop} onImportedSet={noop} />,
    );
    const html = crates(true);
    expect(html).not.toContain("<h2");
    expect(html).not.toContain('id="library-crates"');
    expect(html).toMatch(/data-tour="library-crates"[\s\S]*?<button[^>]*aria-label="Εισαγωγή M3U8 ή M3U ως set ή crate"[^>]*>[\s\S]*?Εισαγωγή M3U8<\/button>/);
    expect(crates(false)).toMatch(/id="library-crates"[\s\S]*?<h2[^>]*>[\s\S]*?Crates<\/h2>/);
  } finally {
    caps.mockRestore();
  }
});
