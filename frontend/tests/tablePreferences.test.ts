import { describe, expect, test } from "bun:test";
import { PreferenceStorage } from "../src/lib/preferenceStorage";
import { clampColumnWidth, createTablePreferenceStore, LEGACY_COLUMN_WIDTHS_KEY, LIBRARY_COLUMNS, readTablePreferences, TABLE_PREFERENCES_KEY } from "../src/lib/tablePreferences";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  let writes = 0;
  return {
    values,
    get writes() { return writes; },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; values.set(key, value); },
  };
}

describe("Library column preferences", () => {
  test("migrates valid user widths, clamps minimums, and keeps compact settings separate", () => {
    const legacy = JSON.stringify({ "compact-track": 226.609375, "compact-key": 48, "compact-bpm": 60,
      track: 380.84375, substyle: 95.625, energy: 53.390625, key: 51.59375,
      "soundcloud-likes": 48.1875, created: 80.59375, bpm: 90, status: 900, added: "400", unknown: 500 });
    const storage = memoryStorage({ [LEGACY_COLUMN_WIDTHS_KEY]: legacy });
    const store = createTablePreferenceStore(storage);
    expect(store.getSnapshot().widths).toMatchObject({ track: 381, substyle: 124, energy: 72, key: 52,
      "soundcloud-likes": 50, created: 81, bpm: 90, status: 640, added: 97 });
    expect(Object.keys(store.getSnapshot().widths)).toHaveLength(LIBRARY_COLUMNS.length);
    expect(storage.writes).toBe(0);
    store.migrate();
    store.migrate();
    expect(storage.writes).toBe(1);
    expect(storage.getItem(LEGACY_COLUMN_WIDTHS_KEY)).toBe(legacy);
    expect(createTablePreferenceStore(storage).getSnapshot()).toEqual(store.getSnapshot());
  });

  test("defaults hide only valence, file quality, genre, created date, and the play columns", () => {
    const preferences = readTablePreferences(null);
    expect(Object.entries(preferences.visibility).filter(([, visible]) => !visible).map(([id]) => id))
      .toEqual(["valence", "quality", "genre", "last", "plays", "created"]);
    expect(preferences.visibility.melody).toBe(true);
    expect(preferences.visibility.weirdness).toBe(true);
  });

  test("column visibility is stored per profile; legacy flat visibility belongs to DJ", () => {
    const legacy = JSON.stringify({ version: 2, widths: { bpm: 90 }, visibility: { darkness: true, valence: false, genre: true } });
    const storage = memoryStorage({ [TABLE_PREFERENCES_KEY]: legacy });
    let profile: "dj" | "therapy" = "therapy";
    const store = createTablePreferenceStore(storage, () => profile);
    expect(store.getSnapshot().visibility).toMatchObject({ darkness: false, valence: true, genre: false });
    expect(store.getSnapshot().widths.bpm).toBe(90);
    expect(readTablePreferences(legacy, null, "dj").visibility).toMatchObject({ darkness: true, valence: false, genre: true });

    store.migrate();
    const stored = JSON.parse(storage.getItem(TABLE_PREFERENCES_KEY)!);
    expect(stored.visibility.dj).toEqual({ darkness: true, valence: false, genre: true });
    expect(stored.visibility.therapy).toMatchObject({ darkness: false, valence: true });

    store.setVisible("melody", false);
    profile = "dj";
    expect(store.getSnapshot().visibility).toMatchObject({ darkness: true, valence: false, genre: true, melody: true });
    profile = "therapy";
    expect(store.getSnapshot().visibility.melody).toBe(false);
    expect(Object.keys(store.getSnapshot().widths)).toHaveLength(LIBRARY_COLUMNS.length);
  });

  test("ignores malformed, oversized, wrongly typed and unsupported persisted state", () => {
    const defaults = readTablePreferences(null);
    for (const raw of ["{", "null", "[]", '"text"', JSON.stringify({ version: 3, widths: { track: 600 } }), " ".repeat(8193)]) {
      expect(readTablePreferences(raw)).toEqual(defaults);
    }
    const invalid = JSON.stringify({ version: 2, widths: { track: -1, bpm: "100", melody: null, weirdness: 1e30 },
      visibility: { track: false, genre: true, energy: 0, created: "yes", invented: true } });
    const preferences = readTablePreferences(invalid);
    expect(preferences.widths).toMatchObject({ track: 261, bpm: 52, melody: 112, weirdness: 640 });
    expect(preferences.visibility).toMatchObject({ track: true, genre: true, energy: true, created: false });
    expect(Object.keys(preferences.visibility)).toHaveLength(LIBRARY_COLUMNS.length);
  });

  test("title and bar columns shrink below their defaults; reset restores the defaults", () => {
    expect([clampColumnWidth("track", 100), clampColumnWidth("energy", 10), clampColumnWidth("status", 10)]).toEqual([261, 72, 122]);
    expect(clampColumnWidth("track", Number.NaN)).toBe(381);
    expect(readTablePreferences(null).widths).toMatchObject({ track: 381, energy: 112, darkness: 112, melody: 112, weirdness: 139 });
  });

  test("size reset preserves visibility and supports resetting a single column", () => {
    const store = createTablePreferenceStore(memoryStorage());
    store.setVisible("created", true);
    store.setVisible("energy", false);
    store.setWidth("track", 500);
    store.setWidth("bpm", 120);
    store.resetWidths("track");
    expect(store.getSnapshot().widths.track).toBe(381);
    expect(store.getSnapshot().widths.bpm).toBe(120);
    store.resetWidths();
    expect(store.getSnapshot().widths).toEqual(readTablePreferences(null).widths);
    expect(store.getSnapshot().visibility).toMatchObject({ created: true, energy: false });
    store.setVisible("track", false);
    expect(store.getSnapshot().visibility.track).toBe(true);
  });

  test("interleaved mounts preserve each other's latest widths and visibility", () => {
    const storage = memoryStorage();
    const first = createTablePreferenceStore(storage);
    const second = createTablePreferenceStore(storage);
    const previous = first.getSnapshot();
    expect(first.getSnapshot()).toBe(previous);
    second.setVisible("genre", true);
    first.setWidth("bpm", 124);
    second.setWidth("track", 450);
    first.setVisible("darkness", false);
    const remounted = createTablePreferenceStore(storage).getSnapshot();
    expect(remounted.visibility).toMatchObject({ genre: true, darkness: false });
    expect(remounted.widths).toMatchObject({ bpm: 124, track: 450 });
    expect(first.getSnapshot()).not.toBe(previous);
    expect(previous.widths.bpm).toBe(52);
  });

  test("notifies table/menu subscribers immediately and cleans up browser-change listeners", () => {
    const storage = memoryStorage();
    const events = new EventTarget();
    const original = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: events });
    try {
      const store = createTablePreferenceStore(storage);
      let notifications = 0;
      const unsubscribe = store.subscribe(() => { notifications++; });
      store.setWidth("track", 460);
      expect(notifications).toBe(1);
      storage.setItem(TABLE_PREFERENCES_KEY, JSON.stringify({ version: 2, widths: { track: 550 }, visibility: { last: true } }));
      const change = Object.assign(new Event("storage"), { key: TABLE_PREFERENCES_KEY });
      events.dispatchEvent(change);
      expect(notifications).toBe(2);
      expect(store.getSnapshot().widths.track).toBe(550);
      expect(store.getSnapshot().visibility.last).toBe(true);
      unsubscribe();
      events.dispatchEvent(change);
      store.setVisible("genre", true);
      expect(notifications).toBe(2);
    } finally {
      if (original) Object.defineProperty(globalThis, "window", original);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("desktop writes survive a new PreferenceStorage and table store without browser storage", async () => {
    const legacy = '{"compact-track":226.609375,"track":480,"energy":120}';
    const saved: Record<string, string> = { [LEGACY_COLUMN_WIDTHS_KEY]: legacy, "cm:unrelated": "preserve" };
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "PATCH") Object.assign(saved, JSON.parse(init.body as string));
      return Response.json(saved);
    }) as typeof fetch;
    const options = { desktop: () => true, fetcher, webStorage: () => { throw new Error("desktop must not access localStorage"); } };
    const preferences = new PreferenceStorage(options);
    await preferences.load();
    const store = createTablePreferenceStore(preferences);
    store.migrate();
    store.setVisible("genre", true);
    store.setWidth("melody", 150);
    await preferences.flush();
    const relaunchedPreferences = new PreferenceStorage(options);
    await relaunchedPreferences.load();
    const restored = createTablePreferenceStore(relaunchedPreferences).getSnapshot();
    expect(restored.widths).toMatchObject({ track: 480, energy: 120, melody: 150 });
    expect(restored.visibility.genre).toBe(true);
    expect(saved[LEGACY_COLUMN_WIDTHS_KEY]).toBe(legacy);
    expect(saved["cm:unrelated"]).toBe("preserve");
  });
});

test("web table widths and visibility survive a new localStorage-backed preference adapter", async () => {
  const rawStorage = memoryStorage();
  const webStorage = { ...rawStorage, removeItem: (key: string) => rawStorage.values.delete(key) } as unknown as Storage;
  const options = { desktop: () => false, webStorage: () => webStorage };
  const store = createTablePreferenceStore(new PreferenceStorage(options));
  store.setWidth("track", 510);
  store.setVisible("created", true);
  store.setVisible("darkness", false);
  const restored = createTablePreferenceStore(new PreferenceStorage(options)).getSnapshot();
  expect(restored.widths.track).toBe(510);
  expect(restored.visibility).toMatchObject({ created: true, darkness: false });
});

describe("the split's column set («Ενεργό set δίπλα στα Αρχεία»)", () => {
  const OWNER = ["track", "status", "role", "energy", "darkness", "melody", "bpm", "key", "duration", "wave", "substyle", "last"];
  const shown = (visibility: Record<string, boolean>) => Object.entries(visibility).filter(([, on]) => on).map(([id]) => id).sort();

  test("defaults: the owner's twelve; therapy turns darkness off and valence on", () => {
    expect(shown(readTablePreferences(null, null, "dj", "split").visibility)).toEqual([...OWNER].sort());
    expect(shown(readTablePreferences(null, null, "therapy", "split").visibility))
      .toEqual([...OWNER.filter(id => id !== "darkness"), "valence"].sort());
  });

  test("split maps are stored under `split`, per profile, and an invalid one is ignored", () => {
    let profile: "dj" | "therapy" = "dj";
    const storage = memoryStorage();
    const store = createTablePreferenceStore(storage, () => profile);
    store.setVisible("loudness", true, "split");
    profile = "therapy";
    store.setVisible("bpm", false, "split");
    const stored = JSON.parse(storage.getItem(TABLE_PREFERENCES_KEY)!);
    expect(stored.split.dj.loudness).toBe(true);
    expect(stored.split.therapy.bpm).toBe(false);
    expect(store.getSnapshot("split").visibility.bpm).toBe(false);
    profile = "dj";
    expect(store.getSnapshot("split").visibility).toMatchObject({ loudness: true, bpm: true });
    for (const split of [[1, 2], "x", { dj: "nope" }]) {
      const raw = JSON.stringify({ version: 2, widths: {}, visibility: {}, split });
      expect(shown(readTablePreferences(raw, null, "dj", "split").visibility)).toEqual([...OWNER].sort());
    }
    // Over-long stored JSON is ignored as a whole, as before.
    const long = JSON.stringify({ version: 2, widths: {}, visibility: {}, split: { dj: { loudness: true }, pad: "x".repeat(9000) } });
    expect(readTablePreferences(long, null, "dj", "split").visibility.loudness).toBe(false);
  });

  test("a main save with no split stored is today's JSON byte for byte", () => {
    const storage = memoryStorage();
    const store = createTablePreferenceStore(storage, () => "dj");
    store.setVisible("genre", true);
    const saved = storage.getItem(TABLE_PREFERENCES_KEY)!;
    expect(saved.startsWith('{"version":2,"rev":1,"widths":{')).toBe(true);
    expect(Object.keys(JSON.parse(saved))).toEqual(["version", "rev", "widths", "visibility"]);
    expect(saved).not.toContain('"split"');
  });

  test("a split save keeps the main visibility and the widths; widths are shared; each set keeps the other's map", () => {
    const storage = memoryStorage();
    const store = createTablePreferenceStore(storage, () => "dj");
    store.setVisible("genre", true);
    store.setWidth("bpm", 90);
    store.setVisible("genre", false, "split");
    store.setVisible("created", true);
    const stored = JSON.parse(storage.getItem(TABLE_PREFERENCES_KEY)!);
    expect(Object.keys(stored)).toEqual(["version", "rev", "widths", "visibility", "split"]);
    expect(stored.visibility.dj).toMatchObject({ genre: true, created: true });
    expect(stored.split.dj.genre).toBe(false);
    expect(store.getSnapshot("split").widths.bpm).toBe(90);
    expect(store.getSnapshot("main").visibility.genre).toBe(true);
    expect(store.getSnapshot("split").visibility.genre).toBe(false);
    // Two stores over one storage, interleaved, still keep each other's writes.
    const other = createTablePreferenceStore(storage, () => "dj");
    other.setVisible("plays", true, "split");
    store.setVisible("quality", true);
    expect(other.getSnapshot("split").visibility).toMatchObject({ plays: true, genre: false });
    expect(store.getSnapshot().visibility).toMatchObject({ quality: true, genre: true, created: true });
  });

  test("a width written while split reaches a subscriber that reads the split's snapshot", () => {
    const storage = memoryStorage();
    const store = createTablePreferenceStore(storage, () => "dj");
    let calls = 0;
    const unsubscribe = store.subscribe(() => { calls++; });
    store.setWidth("track", 500);
    expect(calls).toBe(1);
    expect(store.getSnapshot("split").widths.track).toBe(500);
    store.resetWidths();
    expect(calls).toBe(2);
    expect(store.getSnapshot("split").widths.track).toBe(LIBRARY_COLUMNS.find(c => c.id === "track")!.width);
    unsubscribe();
  });
});
