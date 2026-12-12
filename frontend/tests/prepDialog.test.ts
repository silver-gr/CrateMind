import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { hasOpenSurface, isTypingTarget, prepShortcutSurface, suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { parsePrepSource, PREP_PATH, type PrepSource } from "../src/lib/prepQueue";
import { onPrepRequest, openPrep, restorePrepFocus } from "../src/lib/prepWindow";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("AppShell mounts one unkeyed prep window that reports its state and unmounts the walk on close", () => {
  expect(source("components/layout/AppShell.tsx").match(/<PrepDialog(?:\s|\/)[^>]*>/g)).toEqual(["<PrepDialog />"]);
  const dialog = source("components/PrepDialog.tsx");
  expect(dialog).toContain('noteWindowOpen("prep", open)');
  expect(dialog).toContain('return () => noteWindowOpen("prep", false)');
  expect(dialog).toContain('onOpenChange={next => { if (!next) setSource(null); }}');
  expect(dialog).toContain("{open && source && (");
  expect(dialog).toContain("<Prep source={source}");
  const body = source("pages/Prep.tsx");
  expect(body).toMatch(/useEffect\(\(\) => \(\) => \{\s+abortRef\.current\?\.abort\(\);[\s\S]*?\}, \[key\]\);/);
  expect(body).toContain("active = false; abort.abort();");
});

test("the window has a 1,100 px cap, 32 px clearance and an accessible source description", () => {
  const dialog = source("components/PrepDialog.tsx");
  expect(dialog).toContain("sm:max-w-[1100px]");
  expect(dialog).toContain("w-[calc(100%-32px)]");
  expect(dialog).toContain("h-[min(88dvh,calc(100dvh-32px))]");
  const body = source("pages/Prep.tsx");
  expect(body).toMatch(/<DialogTitle[^>]*>Γρήγορη προετοιμασία<\/DialogTitle>/);
  expect(body).toMatch(/<DialogDescription[^>]*>\{title\}<\/DialogDescription>/);
  expect(body).toContain("loaded?.title ?? sourceTitle(source)");
  expect(body).toContain("overflow-y-auto overscroll-contain");
});

test("the set, split, selection, palette and tour open prep without a route change", () => {
  expect(source("pages/SetBuilder.tsx")).toMatch(/prep: .*openPrep\(\{ kind: "set", setId \},\s*document\.querySelector<HTMLButtonElement>\('\[data-rail-head\] \[data-tour="set-menu"\]'\)\)/);
  const split = source("components/library/SetSplitColumn.tsx");
  expect(split).toMatch(/prep: libraryProfile === "dj" && activeSetId !== null .*openPrep\(\{ kind: "set", setId: activeSetId \}, quickPrepButton\.current\)/);
  expect(split).toContain('"Γρήγορη προετοιμασία…": quickPrepButton');
  expect(source("pages/Library.tsx")).toMatch(/prep: isDj \? list => \{\s+handOffTracks\(list\);\s+const ids = list\.slice\(0, PREP_MAX\).+\n\s+openPrep\(\{ kind: "tracks", ids, cut: list.length > PREP_MAX \? true : undefined \},\s*tableBox\.current\?\.querySelector<HTMLButtonElement>\("\[data-track-index\]\[data-menu-target\] \[data-playback-toggle\]"\)\)/);
  const palette = source("components/CommandPalette.tsx");
  expect(palette).toContain('{ to: PREP_PATH, label: "Γρήγορη προετοιμασία"');
  expect(palette).toMatch(/if \(to === PREP_PATH\) openPrep\(\{ kind: "query", q: PREP_DEFAULT_QUERY \}\);\s+else if \(!openSettingsHref\(to\)\) navigate/);
  expect(source("components/TourCoach.tsx")).toContain('if (target.kind === "prep") openPrep({ kind: "query", q: PREP_DEFAULT_QUERY })');
});

test("/prep?set=1 dispatches the set source and its alias replaces the address with the Library", () => {
  const app = source("app/App.tsx");
  expect(app).toContain('<Route path={PREP_PATH} element={<PrepRoute />} />');
  expect(app).toMatch(/function PrepRoute\(\) \{\s+const \{ search \} = useLocation\(\);\s+useEffect\(\(\) => \{ openPrep\(parsePrepSource\(search\)\); \}, \[search\]\);\s+return <Navigate to="\/library" replace \/>;/);
  const dialog = source("components/PrepDialog.tsx");
  expect(dialog).toMatch(/const aliasRedirect = navigationType === "REPLACE" && matchPath\(PREP_PATH, from.pathname\)\s+&& location.pathname === "\/library" && !location.search && !location.hash;\s+if \(!aliasRedirect\) setSource\(null\);/);
  expect(source("pages/Prep.tsx")).toMatch(/<Link to="\/sets" onClick=\{onClose\}[^>]*>Στο Χτίσιμο set<\/Link>/);
  expect(dialog).toContain("onClose={close}");

  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  try {
    const received: { source: PrepSource; returnFocus: HTMLElement | null }[] = [];
    const unsubscribe = onPrepRequest(request => received.push(request));
    const url = new URL("/prep?set=1", "https://example.test");
    expect(url.pathname).toBe(PREP_PATH);
    openPrep(parsePrepSource(url.search));
    const trigger = new EventTarget() as HTMLElement;
    openPrep({ kind: "set", setId: 2 }, trigger);
    unsubscribe();
    openPrep(parsePrepSource("?set=3"));
    expect(received).toEqual([
      { source: { kind: "set", setId: 1 }, returnFocus: null },
      { source: { kind: "set", setId: 2 }, returnFocus: trigger },
    ]);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("prep shortcuts and deck Space work above Settings and yield to surfaces above prep and focused controls", () => {
  const prep = Object.assign(new EventTarget(), {
    tagName: "DIV",
    closest(selector: string): EventTarget | null {
      return selector.includes("[data-prep-dialog]") || selector.includes('[role="dialog"]') ? this : null;
    },
  });
  const control = (tagName: string) => Object.assign(new EventTarget(), {
    tagName,
    closest(selector: string) {
      return tagName === "BUTTON" && selector.startsWith("button,") ? this : prep.closest(selector);
    },
  });
  const settings = control("DIV");
  const openSurfaces = [settings, prep];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    querySelector: () => openSurfaces[0],
    querySelectorAll: () => openSurfaces,
  } });
  try {
    const ownSurface = prepShortcutSurface(prep)!;
    expect(ownSurface).toBe(prep as unknown as HTMLElement);
    expect(hasOpenSurface()).toBe(true);
    expect(isTypingTarget(prep)).toBe(true);
    expect(isTypingTarget(prep, ownSurface)).toBe(false);
    expect(suppressPlaybackShortcut(prep, "Space")).toBe(false);
    for (const code of ["ArrowLeft", "Digit1", "KeyI"]) expect(suppressPlaybackShortcut(prep, code)).toBe(true);
    for (const tag of ["INPUT", "BUTTON"]) expect(suppressPlaybackShortcut(control(tag), "Space")).toBe(true);
    expect(suppressPlaybackShortcut(new EventTarget(), "Space")).toBe(true);

    for (const role of ["alertdialog", "menu"]) {
      openSurfaces.push(Object.assign(control("DIV"), { role }));
      expect(isTypingTarget(prep, ownSurface)).toBe(true);
      expect(suppressPlaybackShortcut(prep, "Space")).toBe(true);
      openSurfaces.pop();
      expect(suppressPlaybackShortcut(prep, "Space")).toBe(false);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("prep restores the opener, or falls back to the remaining surface or the page", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  let active: HTMLElement | null = null;
  const focused: string[] = [];
  function node(name: string, isConnected = true) {
    const target = Object.assign(new EventTarget(), {
      isConnected,
      contains: () => false,
      focus: () => { focused.push(name); active = target as unknown as HTMLElement; },
    });
    return target as unknown as HTMLElement;
  }
  const main = node("page");
  const trigger = node("set menu");
  const detached = node("detached", false);
  const settings = node("settings");
  const surfaces: HTMLElement[] = [];
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    get activeElement() { return active; },
    querySelector: (selector: string) => selector === "main" ? main : null,
    querySelectorAll: () => surfaces,
  } });
  try {
    restorePrepFocus(trigger);
    restorePrepFocus(detached);
    restorePrepFocus(null);
    surfaces.push(settings);
    restorePrepFocus(null);
    expect(focused).toEqual(["set menu", "page", "page", "settings"]);
    expect(source("components/layout/AppShell.tsx")).toContain('<main ref={mainRef} tabIndex={-1}');
    expect(source("components/PrepDialog.tsx")).toContain("restorePrepFocus(target)");
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("the cue and downbeat undo buttons share the toast action and expiry inside the dialog", () => {
  const dialog = source("components/PrepDialog.tsx");
  const page = source("pages/Prep.tsx");
  expect(page).toContain('offerUndo(`prep-downbeat-${id}`, message, trackLine(track)');
  expect(page).toContain('offerUndo(`prep-cues-${id}`, message, trackLine(track), () => void undoKeep');
  expect(dialog).toContain('action: { label: "Αναίρεση", onClick: action.run }');
  expect(dialog).toContain("onAutoClose: clear, onDismiss: clear");
  expect(dialog).toContain("if (!clear()) return;");
  expect(dialog).toMatch(/<DialogContent[\s\S]*undoActions\.map[\s\S]*onClick=\{\(\) => \{ focusDialog\(\); run\(\); \}\}>Αναίρεση<\/Button>[\s\S]*<\/DialogContent>/);
  expect(page).toMatch(/<\/header>\s+\{undoNotice\}[\s\S]*<PrepList/);
});
