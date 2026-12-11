import { afterEach, expect, test } from "bun:test";
import { mayChangeIdentity, mayOfferLink, nativeAction } from "../src/lib/desktopRuntime";
import { canApplyExchange, type ExchangePreview } from "../src/lib/libraryExchange";
import { api } from "../src/lib/api";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("desktop identity choices use resolved entity services and need a local file on one side", () => {
  const may = (web: boolean, services: string[]) => mayChangeIdentity(web, services.map(service => ({ service })));
  for (const services of [["local", "local"], ["local", "soundcloud"], ["spotify", "local"]]) expect(may(false, services)).toBe(true);
  for (const services of [["soundcloud", "spotify"], ["spotify", "spotify"], ["local"], []]) expect(may(false, services)).toBe(false);
  // A service the page could not resolve is not a local file.
  expect(may(false, ["", "soundcloud"])).toBe(false);
  expect(may(true, ["spotify", "soundcloud"])).toBe(true);
});

test("the desktop rule and the backend guard answer the same shared cases", async () => {
  const file = Bun.file(import.meta.dir + "/../../backend/tests/fixtures/identity_local_side.json");
  const { cases } = await file.json() as { cases: { services: string[]; allowed: boolean }[] };
  expect(cases.length).toBeGreaterThanOrEqual(10);
  for (const item of cases) {
    expect([item.services, mayChangeIdentity(false, item.services.map(service => ({ service })))]).toEqual([item.services, item.allowed]);
  }
  // The backend side reads the same file in tests/test_desktop_profile.py::test_local_side_rule_matches_the_shared_cases.
  const backend = await Bun.file(import.meta.dir + "/../../backend/tests/test_desktop_profile.py").text();
  expect(backend).toContain("fixtures/identity_local_side.json");
});

test("the desktop link button needs a local file: the record itself or the candidate beside it", () => {
  expect(mayOfferLink(false, "local")).toBe(true);
  expect(mayOfferLink(false, "local", "soundcloud")).toBe(true);
  expect(mayOfferLink(false, "spotify", "local")).toBe(true);
  expect(mayOfferLink(false, "soundcloud")).toBe(false);
  expect(mayOfferLink(false, "soundcloud", "spotify")).toBe(false);
  expect(mayOfferLink(false, undefined)).toBe(false);
  expect(mayOfferLink(true, "soundcloud", "spotify")).toBe(true);
  expect(mayOfferLink(true, undefined)).toBe(true);
});

test("the link dialog searches every stored source and filters by the shared rule on both runtimes", async () => {
  const text = await Bun.file(import.meta.dir + "/../src/components/IdentityLinker.tsx").text();
  expect(text).toContain('mode: "recordings", service: ""');
  expect(text).not.toContain("Σύνδεση με άλλο τοπικό αρχείο");
  expect(text).not.toMatch(/providerWorkflows \|\| row\.service === "local"/);
  expect(text).toContain("mayOfferLink(providerWorkflows, entityService, targetId ? targetService : undefined)");
  expect(text).toContain("Η σύνδεση δύο εγγραφών παρόχων γίνεται στη web εφαρμογή.");
});

test("native actions use the authenticated HTTP bridge and preserve canceled dialogs", async () => {
  const calls: [unknown, RequestInit | undefined][] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push([url, init]); return Response.json({ canceled: true });
  }) as typeof fetch;
  expect(await nativeAction("pick_library_roots")).toEqual({ canceled: true });
  expect(calls[0][0]).toBe("/api/desktop/native-actions");
  expect(JSON.parse(calls[0][1]!.body as string)).toEqual({ action: "pick_library_roots", arguments: {} });
  await nativeAction("reveal_path", { track_id: 7 });
  expect(JSON.parse(calls[1][1]!.body as string).arguments).toEqual({ track_id: 7 });
});

test("exchange preview confirmation is specific to conflict, current digest and expiry", () => {
  const preview = { status: "ready", conflict: false, expires_at_unix: 100, local_digest: "digest" } as ExchangePreview;
  expect(canApplyExchange(preview, false, 99000)).toBe(true);
  expect(canApplyExchange(preview, false, 100000)).toBe(false);
  expect(canApplyExchange({ ...preview, status: "stale" }, true, 0)).toBe(false);
  expect(canApplyExchange({ ...preview, status: "conflict", conflict: true }, false, 0)).toBe(false);
  expect(canApplyExchange({ ...preview, status: "conflict", conflict: true }, true, 0)).toBe(true);
  expect(canApplyExchange({ ...preview, status: "conflict", local_digest: null }, true, 0)).toBe(false);
});

test("exchange upload leaves multipart boundary to fetch and commit binds preview plus local digest", async () => {
  const calls: RequestInit[] = [];
  globalThis.fetch = (async (_url, init) => { calls.push(init!); return Response.json({}); }) as typeof fetch;
  await api.inspectExchange(new File(["generated"], "fixture.cmexchange"));
  expect(calls[0].body).toBeInstanceOf(FormData);
  expect(calls[0].headers).toBeUndefined();
  await api.commitExchange({ preview_id: "specific-preview", local_digest: "specific-state" } as ExchangePreview, "replace");
  expect(JSON.parse(calls[1].body as string)).toEqual({ preview_id: "specific-preview", decision: "replace", local_digest: "specific-state" });
});

test("structured validation details render readable error text", async () => {
  globalThis.fetch = (async () => Response.json({ detail: [{ msg: "Μη έγκυρη επιλογή" }] }, { status: 422 })) as typeof fetch;
  await expect(api.patchDesktopConfig([])).rejects.toThrow("Μη έγκυρη επιλογή");
});

test("desktop bootstrap installs no PWA event or service-worker listeners", () => {
  const result = Bun.spawnSync(["bun", "--eval", `
    const events = [];
    globalThis.window = { matchMedia: () => ({matches:false}), addEventListener: name => events.push(name) };
    globalThis.document = { documentElement: { dataset: { desktop: 'true' } } };
    Object.defineProperty(globalThis, 'navigator', { value: {
      serviceWorker: { register: () => { throw new Error('desktop registered SW'); } },
      userAgent: '', platform: '', maxTouchPoints: 0
    }, configurable: true });
    await import('./src/lib/pwa.ts');
    if (events.length) throw new Error('desktop registered PWA handlers: ' + events.join(','));
  `], { cwd: import.meta.dir + "/.." });
  expect(result.exitCode).toBe(0);
});

test("the decks stop only after the backend took a folder change or an import: it refuses both while a set records", async () => {
  for (const [file, request] of [["DesktopLibrarySettings", "await api.patchDesktopConfig("], ["LibraryExchangeSettings", "await api.commitExchange("]]) {
    const source = await Bun.file(`${import.meta.dir}/../src/components/${file}.tsx`).text();
    expect(source.split("stopMediaPlayback();")).toHaveLength(2);
    expect(source.indexOf(request)).toBeGreaterThan(0);
    expect(source.indexOf("stopMediaPlayback();")).toBeGreaterThan(source.indexOf(request));
  }
});
