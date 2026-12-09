import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { NowPlayingView } from "../src/components/NowPlayingSettings";
import {
  NOW_PLAYING_HOLD_MS, NOW_PLAYING_LABEL, NOW_PLAYING_TITLE, emptyNowPlaying, stepNowPlaying,
  type NowPlayingSample, type NowPlayingState,
} from "../src/lib/nowPlaying";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { matchSettingsSections, resolveSettingsTarget, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const deck = (name: "A" | "B", trackId: number | null, over: Partial<NowPlayingSample> = {}): NowPlayingSample => ({
  deck: name, trackId, token: 1, regTrackId: trackId, playing: trackId !== null, gain: 1, ...over,
});

/** Runs one tick a second over `ticks`; returns every write and the last state. */
function run(ticks: NowPlayingSample[][], enabled = true, counting = true, start: NowPlayingState = emptyNowPlaying()) {
  let state = start;
  const writes: { at: number; trackId: number; deck: string; startedAt: number }[] = [];
  ticks.forEach((samples, i) => {
    const now = 1_000_000 + i * 1000;
    const step = stepNowPlaying(state, samples, now, 1000, enabled, counting);
    state = step.state;
    if (step.write) writes.push({ at: now, ...step.write });
  });
  return { writes, state };
}

const times = <T,>(n: number, value: T) => Array.from({ length: n }, () => value);

describe("which track is announced", () => {
  test("off: nothing is ever written or kept", () => {
    const { writes, state } = run(times(10, [deck("A", 1)]), false);
    expect(writes).toEqual([]);
    expect(state).toEqual(emptyNowPlaying());
    expect(DEFAULT_PREFS.nowPlaying).toBe(false);
  });

  test("a heard track is written once, after it has led for the hold, with the time it began", () => {
    const { writes } = run(times(10, [deck("A", 1), deck("B", null)]));
    expect(writes).toEqual([{ at: 1_000_000 + NOW_PLAYING_HOLD_MS, trackId: 1, deck: "A", startedAt: 1_000_000 }]);
  });

  test("a loaded but silent or paused deck is never announced", () => {
    const silent = run(times(10, [deck("A", 1, { gain: 0 }), deck("B", 2, { playing: false })]));
    expect(silent.writes).toEqual([]);
    const stale = run(times(10, [deck("A", 1, { regTrackId: 5 })]));
    expect(stale.writes).toEqual([]);
  });

  test("in a mix the louder deck leads; a short cue-in does not move the line", () => {
    const mix = [
      ...times(5, [deck("A", 1), deck("B", 2, { gain: 0 })]),
      ...times(2, [deck("A", 1, { gain: 0.8 }), deck("B", 2, { gain: 0.9 })]), // B leads for 2 s only
      ...times(2, [deck("A", 1), deck("B", 2, { gain: 0.3 })]),
      ...times(6, [deck("A", 1, { gain: 0.2 }), deck("B", 2)]),
    ];
    const { writes } = run(mix);
    expect(writes.map(write => [write.trackId, write.deck])).toEqual([[1, "A"], [2, "B"]]);
    expect(writes[1].startedAt).toBe(1_000_000 + 9 * 1000);
  });

  test("silence keeps the last line, and the same track playing on keeps it unwritten", () => {
    const { writes } = run([...times(5, [deck("A", 1)]), ...times(5, [deck("A", 1, { playing: false })]), ...times(5, [deck("A", 1)])]);
    expect(writes).toHaveLength(1);
  });

  test("the same track loaded again is a new play", () => {
    const { writes } = run([...times(5, [deck("A", 1)]), ...times(5, [deck("A", 1, { token: 2 })])]);
    expect(writes.map(write => write.trackId)).toEqual([1, 1]);
  });

  test("on /tag nothing counts, as for the play history", () => {
    expect(run(times(10, [deck("A", 1)]), true, false).writes).toEqual([]);
  });
});

describe("the hook and the backend", () => {
  const hook = readFileSync(new URL("../src/lib/useNowPlaying.ts", import.meta.url), "utf8");

  test("the hook runs no timer while the switch is off and retries a refused write on its next tick", () => {
    expect(hook).toContain("if (!enabled) return;");
    expect(hook).toContain("errorStatus(cause) === 429");
    const shell = readFileSync(new URL("../src/components/layout/AppShell.tsx", import.meta.url), "utf8");
    expect(shell).toContain("useNowPlaying();");
  });

  test("the hold and the one-a-second limit are what the backend expects", () => {
    const service = readFileSync(new URL("../../backend/app/services/now_playing.py", import.meta.url), "utf8");
    expect(service).toContain('TXT_FILE = "now-playing.txt"');
    expect(service).toContain('JSON_FILE = "now-playing.json"');
    expect(service).toContain("MIN_GAP_S = 1.0");
    expect(hook).toContain("const TICK_MS = 1_000;");
  });
});

describe("Settings", () => {
  test("the card shows the switch, the two paths and, on desktop, the folder button", () => {
    const files = { folder: "/out", txt: "/out/now-playing.txt", json: "/out/now-playing.json" };
    const html = renderToString(<NowPlayingView on={false} onChange={() => {}} files={files} desktop onOpen={() => {}} />);
    expect(html).toContain(NOW_PLAYING_TITLE);
    expect(html).toContain(NOW_PLAYING_LABEL);
    expect(html).toContain("/out/now-playing.txt");
    expect(html).toContain("/out/now-playing.json");
    expect(html).toContain("Άνοιγμα φακέλου");
    const web = renderToString(<NowPlayingView on onChange={() => {}} files={files} desktop={false} onOpen={() => {}} />);
    expect(web).not.toContain("Άνοιγμα φακέλου");
  });

  test("the search finds it in «Σύστημα», and its anchor opens there", () => {
    expect(matchSettingsSections(SETTINGS_SECTIONS, "obs").map(section => section.id)).toContain("system");
    expect(matchSettingsSections(SETTINGS_SECTIONS, "now playing").map(section => section.id)).toContain("system");
    expect(resolveSettingsTarget("now-playing")).toEqual({ section: "system", anchor: "now-playing" });
  });
});
