import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { captureDialogOpener, installDialogActivation, rememberDialogOpener, restoreDialogOpener, withDialogOpener } from "../src/lib/dialogFocus";

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

function fixture() {
  const owner = { activeElement: null as unknown, body: {} };
  let focusedWith: FocusOptions | undefined;
  const opener = {
    isConnected: true,
    ownerDocument: owner,
    matches: () => false,
    closest: () => null,
    focus(options: FocusOptions) { owner.activeElement = opener; focusedWith = options; },
  };
  return { owner, opener, options: () => focusedWith };
}

test("closing a controlled dialog restores its connected opener without scrolling", () => {
  const { owner, opener, options } = fixture();
  expect(restoreDialogOpener(opener as unknown as HTMLElement)).toBe(true);
  expect(owner.activeElement).toBe(opener);
  expect(options()).toEqual({ preventScroll: true });
});

test("a removed opener is skipped, and closing an older dialog leaves the new dialog focused", () => {
  const { owner, opener, options } = fixture();
  opener.isConnected = false;
  expect(restoreDialogOpener(opener as unknown as HTMLElement)).toBe(false);
  opener.isConnected = true;
  owner.activeElement = { closest: () => ({ contains: () => false }) };
  expect(restoreDialogOpener(opener as unknown as HTMLElement)).toBe(false);
  expect(options()).toBeUndefined();
});

test("a nested dialog returns focus to its control inside the still-open parent", () => {
  const { owner, opener } = fixture();
  owner.activeElement = { closest: () => ({ contains: (element: unknown) => element === opener }) };
  expect(restoreDialogOpener(opener as unknown as HTMLElement)).toBe(true);
  expect(owner.activeElement).toBe(opener);
});

test("a click gives the dialog its actual control even when the browser leaves focus elsewhere", async () => {
  const { owner, opener } = fixture();
  let click: EventListener | undefined;
  const doc = { ...owner, addEventListener: (_type: string, handler: EventListener) => { click = handler; } };
  installDialogActivation(doc as unknown as Document);
  click?.({ target: { closest: (selector: string) => selector.includes("button") ? opener : null } } as unknown as Event);
  expect(captureDialogOpener(doc as unknown as Document)).toBe(opener);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(captureDialogOpener(doc as unknown as Document)).toBeNull();
});

test("menu selection and palette handoffs use the persistent opener", async () => {
  const { owner, opener } = fixture();
  const doc = owner as unknown as Document;
  const palette = { matches: (selector: string) => selector.includes("data-dialog-handoff") };
  rememberDialogOpener(palette as unknown as Element, opener as unknown as HTMLElement);
  owner.activeElement = { closest: () => palette };
  expect(captureDialogOpener(doc)).toBe(opener);

  owner.activeElement = { closest: () => null };
  const captured = withDialogOpener(opener as unknown as HTMLElement, () => captureDialogOpener(doc));
  expect(captured).toBe(opener);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(captureDialogOpener(doc)).toBeNull();
});

test("controlled dialogs, custom window surfaces, and sheets share opener restoration", () => {
  const primitive = source("components/ui/dialog.tsx");
  expect(primitive).toContain("rememberDialogOpener");
  expect(primitive).toContain("restoreDialogOpener");
  for (const file of ["components/AboutDialog.tsx", "components/SettingsDialog.tsx", "components/ui/sheet.tsx"]) {
    expect(source(file).includes("<DialogSurface"), file).toBe(true);
  }
});

test("menu and pending duplicate actions keep their originating controls", () => {
  expect(source("components/ui/dropdown-menu.tsx")).toContain("renderEntries(entries, PARTS, () => trigger?.current ?? null)");
  expect(source("components/ui/context-menu.tsx")).toContain('"[data-menu-opener], [data-playback-toggle]"');
  expect(source("components/library/SetSplitColumn.tsx")).toContain("withDialogOpener(splitHead.current");
  const duplicate = source("lib/useSetTrackAddition.tsx");
  expect(duplicate).toMatch(/const opener = captureDialogOpener\(\);[\s\S]*?await api\.getSet[\s\S]*?setRepeats\(\{[^}]*opener/);
  expect(duplicate).toContain("returnFocus={duplicate?.opener}");
  expect(duplicate).toContain("returnFocus={repeats?.opener}");
});
