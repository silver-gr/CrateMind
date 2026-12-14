import { expect, test } from "bun:test";
import { preferenceStorage } from "../src/lib/preferenceStorage";

// 2026-12-14: the Mixtrack's control dump (the shell asks for it once the page loads) reached the MIDI bridge, which
// reads prefs, before main.tsx had loaded the desktop preferences. read() cached the defaults (profileChosen: false),
// the profile question came up, and answering it saved the defaults over the owner's settings.
test("a read before the desktop preferences load keeps nothing: the stored settings win once they load", async () => {
  const realDocument = (globalThis as { document?: unknown }).document;
  const realFetch = globalThis.fetch;
  const patches: unknown[] = [];
  const stored = { "cratemind:prefs:v1": JSON.stringify({ libraryProfile: "dj", profileChosen: true, background: "projectm" }) };
  (globalThis as { document?: unknown }).document = { documentElement: { dataset: { desktop: "true" } } };
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") patches.push(JSON.parse(init.body as string));
    return Response.json(stored);
  }) as typeof fetch;
  try {
    // A fresh copy of the module, so no other test file's cache is in the way.
    const prefs = await import("../src/lib/prefs.ts?before-load");
    expect(prefs.getPref("jogNudge")).toBe(prefs.DEFAULT_PREFS.jogNudge); // the early reader gets the defaults
    prefs.setPref("background", "quiet"); // nothing can be saved yet, and nothing is
    await preferenceStorage.load();
    expect(prefs.getPref("profileChosen")).toBe(true);
    expect(prefs.getPref("background")).toBe("projectm");
    await Promise.resolve();
    expect(patches).toEqual([]);
  } finally {
    (globalThis as { document?: unknown }).document = realDocument;
    globalThis.fetch = realFetch;
  }
});
