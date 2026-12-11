import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { OscOutView } from "../src/components/OscOutSettings";
import {
  OSC_ADDRESSES, OSC_BPM_MAX, OSC_HELP, OSC_KEY_MAX, OSC_LABEL, OSC_PORT_LABEL, OSC_PORT_MAX, OSC_PORT_MIN, OSC_SECONDS_MAX,
  OSC_SECTIONS, OSC_TEXT_MAX, OSC_TITLE, createOscSender, oscBody, oscDeck, oscKey, oscPortOf, oscSection, parseOscPort,
  validOscPort, type OscBody, type OscDeck, type OscDeckInput,
} from "../src/lib/oscOut";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { matchSettingsAnchor, matchSettingsSections, resolveSettingsTarget, SETTINGS_SECTIONS } from "../src/lib/settingsSections";
import type { StructureSection } from "../src/lib/trackStructure";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const twins = JSON.parse(read("../../backend/tests/fixtures/twins/osc_out.json")) as {
  cases: { name: string; input: OscDeckInput; deck: OscDeck | null }[];
};

const baseInput = (): OscDeckInput => ({
  track: { title: "T", artist: "A", file_name: "t.mp3" },
  telemetry: { playing: true, bpm: 140, rate: 1, positionMs: 1000, durationMs: 2000, barPhase: 0.5, loop: false },
  key: "8A", keyShift: 0, structure: null, gain: 1,
});

describe("twin vectors with the backend", () => {
  test("every case of the shared vectors", () => {
    expect(twins.cases.length).toBeGreaterThanOrEqual(8);
    for (const c of twins.cases) expect({ name: c.name, deck: oscDeck(c.input) }).toEqual({ name: c.name, deck: c.deck });
  });

  test("non-finite inputs stay inside the route's bounds", () => {
    const at = (over: Partial<NonNullable<OscDeckInput["telemetry"]>>, gain = 1) => {
      const input = baseInput();
      return oscDeck({ ...input, telemetry: { ...input.telemetry!, ...over }, gain })!;
    };
    expect(at({ bpm: NaN }).bpm).toBe(0);
    expect(at({ rate: Infinity }).bpm).toBe(0);
    expect(at({ positionMs: NaN }).position).toBe(0);
    expect(at({ barPhase: NaN }).beat).toBe(-1);
    expect(at({}, NaN).gain).toBe(0);
    const deck = at({ bpm: NaN, rate: Infinity, positionMs: NaN, durationMs: -Infinity, barPhase: NaN }, NaN);
    const parsed = JSON.parse(JSON.stringify(oscBody(9000, deck, null))) as OscBody;
    const back = parsed.decks.A!;
    for (const field of ["bpm", "position", "duration", "beat", "gain"] as const) {
      expect(typeof back[field]).toBe("number");
      expect(Number.isFinite(back[field])).toBe(true);
    }
    expect(parsed.decks.B).toBeNull();
  });
});

describe("oscSection", () => {
  const sec = (start_s: number, bass: boolean, kind?: string): StructureSection => ({ start_s, beats: 32, bass, level: 0.5, ...(kind ? { kind } : {}) });
  const sure = (sections: StructureSection[]) => ({ quality: 0.9, sections });
  test("the part the playhead is in", () => {
    const drop = sure([sec(10, false), sec(20, true, "buildup"), sec(40, true), sec(80, false), sec(100, true), sec(140, false)]);
    expect(oscSection({ quality: 0.5, sections: drop.sections }, 50)).toBe("");
    expect(oscSection(null, 50)).toBe("");
    expect(oscSection(undefined, 50)).toBe("");
    expect(oscSection(drop, 5)).toBe("");
    expect(oscSection(drop, 10)).toBe("intro");
    expect(oscSection(drop, 25)).toBe("buildup");
    expect(oscSection(drop, 40)).toBe("drop");
    expect(oscSection(drop, 90)).toBe("break");
    expect(oscSection(drop, 120)).toBe("main");
    expect(oscSection(drop, 150)).toBe("outro");
    expect(oscSection(sure([sec(0, false), sec(30, true)]), 31)).toBe("main");
    expect(oscSection(sure([]), 31)).toBe("");
  });
});

describe("oscKey", () => {
  test("the sounding key as a Camelot code", () => {
    expect(oscKey("E minor", 0)).toBe("9A");
    expect(oscKey("8A", 1)).toBe("3A");
    expect(oscKey("~8A", 0)).toBe("8A");
    expect(oscKey(null, 0)).toBe("");
    expect(oscKey("   ", 1)).toBe("");
    expect(oscKey("not a key at all", 0)).toBe("not a key at");
    expect(oscKey("not a key at all", 0).length).toBe(OSC_KEY_MAX);
  });
});

describe("ports", () => {
  test("valid, typed and stored ports", () => {
    expect(validOscPort(1023)).toBe(false);
    expect(validOscPort(1024)).toBe(true);
    expect(validOscPort(65535)).toBe(true);
    expect(validOscPort(65536)).toBe(false);
    expect(validOscPort(9000.5)).toBe(false);
    expect(validOscPort("9000")).toBe(false);
    expect(parseOscPort(" 9000 ")).toBe(9000);
    for (const bad of ["80", "abc", "", "9000.0", "123456"]) expect(parseOscPort(bad)).toBeNull();
    expect(oscPortOf(12000)).toBe(12000);
    expect(oscPortOf(80)).toBe(9000);
    expect(oscPortOf("9001")).toBe(9000);
    expect(oscPortOf(undefined)).toBe(9000);
  });
});

describe("twins with the backend's constants", () => {
  const py = read("../../backend/app/services/osc_out.py");
  const constant = (name: string) => {
    const match = py.match(new RegExp(`^${name} = (\\d+)$`, "m"));
    expect(match).not.toBeNull();
    return Number(match![1]);
  };
  test("bounds, sections, addresses and the destination", () => {
    expect(constant("PORT_MIN")).toBe(OSC_PORT_MIN);
    expect(constant("PORT_MAX")).toBe(OSC_PORT_MAX);
    expect(constant("TEXT_MAX")).toBe(OSC_TEXT_MAX);
    expect(constant("KEY_MAX")).toBe(OSC_KEY_MAX);
    expect(constant("BPM_MAX")).toBe(OSC_BPM_MAX);
    expect(constant("SECONDS_MAX")).toBe(OSC_SECONDS_MAX);
    const sections = py.match(/^SECTIONS = \((.*)\)$/m);
    expect(sections).not.toBeNull();
    expect([...sections![1].matchAll(/"([a-z]*)"/g)].map(m => m[1])).toEqual([...OSC_SECTIONS]);
    const block = py.match(/^ADDRESSES = \(([\s\S]*?)^\)$/m);
    expect(block).not.toBeNull();
    const pairs = [...block![1].matchAll(/\("([a-z]+)", "([ifs])"\)/g)].map(m => [m[1], m[2]]);
    expect(pairs).toEqual(OSC_ADDRESSES.map(([name, tag]) => [name, tag]));
    expect(py).toMatch(/^LOOPBACK = "127\.0\.0\.1"$/m);
    expect(OSC_HELP).toContain("127.0.0.1");
  });
});

describe("createOscSender", () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const loaded = (n: number): OscBody => oscBody(9000, { ...oscDeck(baseInput())!, position: n }, null);
  const empty = (): OscBody => oscBody(9000, null, null);
  function harness(initial: () => OscBody) {
    let next = initial;
    const sent: OscBody[] = [];
    const pending: { resolve: () => void; reject: (e: unknown) => void }[] = [];
    let sendThrows = false;
    const sender = createOscSender(() => next(), body => {
      if (sendThrows) throw new Error("sync");
      sent.push(body);
      return new Promise<void>((resolve, reject) => pending.push({ resolve: () => resolve(), reject }));
    });
    return {
      sender, sent, pending,
      set: (fn: () => OscBody) => { next = fn; },
      throwOnSend: (on: boolean) => { sendThrows = on; },
      resolve: async () => { pending.shift()!.resolve(); await settle(); },
      reject: async () => { pending.shift()!.reject(new Error("refused")); await settle(); },
    };
  }

  test("(a) a loaded deck sends on every tick", async () => {
    const h = harness(() => loaded(1));
    for (let i = 0; i < 3; i++) { h.sender.tick(); await h.resolve(); }
    expect(h.sent.length).toBe(3);
  });

  test("(b) both empty: the empty state once, again only after a deck was loaded", async () => {
    const h = harness(empty);
    h.sender.tick(); await h.resolve();
    expect(h.sent).toEqual([empty()]);
    h.sender.tick(); await settle();
    h.sender.tick(); await settle();
    expect(h.sent.length).toBe(1);
    h.set(() => loaded(2));
    h.sender.tick(); await h.resolve();
    h.set(empty);
    h.sender.tick(); await h.resolve();
    h.sender.tick(); await settle();
    expect(h.sent).toEqual([empty(), loaded(2), empty()]);
  });

  test("(c) a refused empty send is sent again", async () => {
    const h = harness(empty);
    h.sender.tick(); await h.reject();
    h.sender.tick(); await h.resolve();
    expect(h.sent).toEqual([empty(), empty()]);
  });

  test("(d) ticks during a request make exactly one follow-up, read after it ends", async () => {
    const h = harness(() => loaded(1));
    h.sender.tick();
    h.set(() => loaded(2));
    h.sender.tick(); h.sender.tick();
    await settle();
    expect(h.sent.length).toBe(1);
    h.set(() => loaded(3));
    await h.resolve();
    expect(h.sent).toEqual([loaded(1), loaded(3)]);
    await h.resolve();
    expect(h.sent.length).toBe(2);
    expect(h.pending.length).toBe(0);
  });

  test("(e) a rejected send leaves no unhandled rejection and the next tick sends", async () => {
    const unhandled: unknown[] = [];
    const note = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", note);
    try {
      const h = harness(() => loaded(1));
      h.sender.tick(); await h.reject();
      await settle();
      h.sender.tick(); await h.resolve();
      expect(h.sent.length).toBe(2);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", note);
    }
  });

  test("(f) after cancel nothing is sent, a pending follow-up included", async () => {
    const h = harness(() => loaded(1));
    h.sender.tick();
    h.sender.tick();
    h.sender.cancel();
    await h.resolve();
    h.sender.tick();
    await settle();
    expect(h.sent.length).toBe(1);
  });

  test("(g) a throwing read or send never throws out of tick", async () => {
    const h = harness(() => { throw new Error("read"); });
    expect(() => h.sender.tick()).not.toThrow();
    await settle();
    expect(h.sent.length).toBe(0);
    h.set(() => loaded(1));
    h.throwOnSend(true);
    expect(() => h.sender.tick()).not.toThrow();
    await settle();
    h.throwOnSend(false);
    h.sender.tick(); await h.resolve();
    expect(h.sent).toEqual([loaded(1)]);
  });
});

describe("wiring", () => {
  test("the hook, the shell, Settings, the preferences and the API", () => {
    const hook = read("../src/lib/useOscOut.ts");
    const guard = hook.indexOf("if (!enabled) return;");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(hook.indexOf("setInterval"));
    expect(hook).toContain("subscribeDeckPlayState(");
    expect(hook).toContain("sender.cancel()");
    expect(hook).toContain("shownKey(");
    expect(read("../src/components/layout/AppShell.tsx")).toContain("useOscOut();");
    expect(read("../src/pages/Settings.tsx")).toContain("<OscOutSettings />");
    expect(DEFAULT_PREFS.oscOut).toBe(false);
    expect(DEFAULT_PREFS.oscPort).toBe(9000);
    expect(read("../src/lib/api.ts")).toContain('"/osc-out"');
  });
});

describe("the Settings card", () => {
  test("renders the switch, the port and the twelve addresses", () => {
    const html = renderToString(<OscOutView on={false} onChange={() => {}} port={9000} onPort={() => {}} />);
    expect(html).toContain(OSC_TITLE);
    expect(html).toContain(OSC_LABEL);
    expect(html).toContain('id="settings-osc-out"');
    expect(html).toContain('value="9000"');
    expect(html).toContain(OSC_PORT_LABEL);
    for (const [name] of OSC_ADDRESSES) expect(html).toContain("/cratemind/deck/a/" + name);
    expect(html).toContain("Το ίδιο για το deck b");
  });

  test("the Settings search finds it", () => {
    expect(matchSettingsSections(SETTINGS_SECTIONS, "osc").map(s => s.id)).toContain("system");
    expect(matchSettingsSections(SETTINGS_SECTIONS, "udp θύρα").map(s => s.id)).toContain("system");
    expect(resolveSettingsTarget("osc-out")).toEqual({ section: "system", anchor: "osc-out" });
    expect(matchSettingsAnchor("system", "osc")?.id).toBe("osc-out");
  });
});

describe("the privacy pages", () => {
  test("both name «Έξοδος OSC» and its one destination, 127.0.0.1", () => {
    for (const path of ["../../docs/PRIVACY.md", "../../docs/PRIVACY.en.md"]) {
      const page = read(path);
      expect(page).toContain("«Έξοδος OSC»");
      expect(page).toContain("127.0.0.1");
    }
  });
});
