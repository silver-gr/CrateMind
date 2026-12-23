// The strip under the current row of «Μία οθόνη» (src/one/list/OpenRow.tsx): whole sizes at every width, what it says of a track, and that
// each press writes what the key beside it writes.
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act } from "react";
import * as strip from "../src/components/structure/PartStrip";
import * as waveform from "../src/components/ui/TrackWaveform";
import * as grids from "../src/lib/beatGrid";
import * as measured from "../src/lib/useMeasuredFacts";
import type { PartChip } from "../src/lib/partStrip";
import * as player from "../src/lib/player";
import { resetPrefs } from "../src/lib/prefs";
import * as hints from "../src/lib/ratingHints";
import * as platform from "../src/lib/settingsWindow";
import * as downbeats from "../src/lib/trackDownbeat";
import * as excerpts from "../src/lib/trackExcerpts";
import * as structures from "../src/lib/trackStructureStore";
import type { Track } from "../src/lib/types";
import * as parts from "../src/lib/usePartChips";
import type { Listen } from "../src/one/list/listen";
import { OpenRow, openRowPlan } from "../src/one/list/OpenRow";
import * as rating from "../src/one/list/rowRating";
import { currentStep, openStep, resetStepsForTests } from "../src/one/steps";
import { onePage } from "./onePage";

const at = onePage();
const T = { id: 5, title: "Δοκιμή", artist: "Κάποιος", extension: ".aiff", duration: 300, bpm: 140, loudness_lufs: -8.84, quality: "ok", personal_status: "approved", set_role: "opener", energy: 8, darkness: null, melody: 5, psy_substyle: "forest" } as unknown as Track;
const chip = (start_s: number, end_s: number) => ({ start_s, end_s, kind: "drop", name: "Drop", bars: 16, part: "Drop", short: "Drop", unsure: false }) as unknown as PartChip;

let did: unknown[], read: (number | null)[], loaded: boolean, listen: Listen, spies: { mockRestore(): void }[];
let shown: { chips: readonly PartChip[]; onPick?(chip: PartChip, i: number): void };
const note = (name: string) => (...args: unknown[]) => { did.push([name, ...args]); };
const draw = (track: Track = T, w = 2300) => at.render(<OpenRow track={track} w={w} h={156} listen={listen} />);
const rest = () => act(async () => { jest.advanceTimersByTime(200); });
const button = (text: string) => at.all("button").find(box => (box.getAttribute("aria-label") ?? box.textContent).startsWith(text))!;
const wrote = () => did.splice(0).map(one => (one as [string, { patch: object }, Track[]])).map(([, action, tracks]) => [action.patch, tracks.map(one => one.id)]);

beforeEach(() => {
  jest.useFakeTimers();
  resetPrefs(); resetStepsForTests(); openStep("/library?q=night");
  did = []; read = []; loaded = false;
  listen = { id: null, at: (of, s) => note("at")(of.id, s), toggle: of => note("toggle")(of.id), follow() {}, stop() {}, position: () => null };
  spies = [
    spyOn(platform, "isMacPlatform").mockReturnValue(true),
    spyOn(player, "usePlayer").mockImplementation(() => ({ slots: { A: { track: loaded ? T : null }, B: { track: null } } }) as never),
    spyOn(measured, "useMeasuredFacts").mockImplementation(track => { read.push(track?.id ?? null); return track ? { readiness: { state: "ready" }, longest: { state: "bars", bars: 43, start_s: 60 } } : { readiness: { state: "loading" }, longest: { state: "loading" } }; }),
    spyOn(grids, "useBeatGridDtoState").mockReturnValue(null), spyOn(downbeats, "useDownbeat").mockReturnValue({ value: null, ready: true, failed: false } as never),
    spyOn(structures, "useTrackStructureState").mockReturnValue(null), spyOn(parts, "usePartChips").mockReturnValue([chip(0, 100.1), chip(100.1, 300)]),
    spyOn(excerpts, "trackExcerpts").mockReturnValue([{ kind: "groove", start: 66, end: 90 }, { kind: "contrast", start: 198, end: 210 }]),
    spyOn(strip, "PartStripView").mockImplementation(((p: typeof shown) => { shown = p; return null; }) as never), spyOn(waveform, "TrackWaveform").mockReturnValue(null),
    spyOn(hints, "useRatingHints").mockImplementation(id => (id ? { track_id: id, hints: { darkness: { band: 4, confidence: 0.7 } } } : null)),
    spyOn(rating, "rateRows").mockImplementation((action, tracks) => { note("rate")(action, tracks); }),
  ];
});
afterEach(async () => { await at.unmount(); spies.forEach(one => one.mockRestore()); jest.useRealTimers(); resetPrefs(); resetStepsForTests(); });

test("everything in it stands on whole pixels and ends where the row ends, at every width of the list", () => {
  for (let w = 640; w <= 2600; w++) {
    const plan = openRowPlan(w), bands = plan.tight ? plan.meters : plan.meters - 102;
    expect([(bands - 16) % 5, (bands - 8) % 3, Object.values(plan).every(value => typeof value === "boolean" || Number.isInteger(value))], String(w)).toEqual([0, 0, true]);
    // Where neither facts nor wave find room the choices end before the row does.
    expect(plan.picksX + plan.picks <= Math.max(w - 16, 640), String(w)).toBe(true);
    if (plan.wave) expect(plan.picksX + plan.picks, String(w)).toBe(w - 16);
  }
  // As drawn: 2300 with the set open and closed, 1440 closed and open.
  expect([1452, 2300, 1440, 780].map(openRowPlan).map(({ facts, wave, meters, picks }) => [facts, wave, meters, picks])).toEqual([[300, 330, 338, 384], [356, 1034, 398, 412], [300, 318, 338, 384], [0, 0, 353, 375]]);
});

test("what is known of the track, asked for only when he stays on it", async () => {
  await draw();
  expect(read.every(id => id === null)).toBe(true);
  expect(at.text()).toContain("AIFF · OK−8,8 LUFSΚάποιος, όλαForest, όλα");
  await rest();
  expect([read.at(-1), at.text().startsWith("Έτοιμο για mix ✓Break ≈ 43 bars")]).toEqual([5, true]);
  await at.press(button("Κάποιος, όλα"));
  expect(currentStep()).toBe("/library?q=night+artist%3A%22%CE%9A%CE%AC%CF%80%CE%BF%CE%B9%CE%BF%CF%82%22");
  await at.press(button("Forest, όλα"));
  expect(new URLSearchParams(currentStep().split("?")[1]).get("q")).toBe('night artist:"Κάποιος" substyle:forest');
  await draw({ ...T, quality: "transcode", artist: null, psy_substyle: null } as Track);
  expect([at.text().includes("AIFF · Ύποπτο transcode"), at.text().includes("όλα")]).toEqual([true, false]);
});

test("a press on a band, a status, a role writes that; on the lit one it takes it back", async () => {
  await draw(); await rest();
  await at.press(button("Ενέργεια: ροή")); await at.press(button("Ενέργεια: ώθηση")); await at.press(button("Σκοτεινότητα: πολύ (πρόταση)"));
  await at.press(button("Δοκιμή")); await at.press(button("Εγκεκριμένο")); await at.press(button("Γέφυρα")); await at.press(button("Άνοιγμα"));
  expect(wrote()).toEqual([[{ energy: 6 }, [5]], [{ energy: null }, [5]], [{ darkness: 8 }, [5]], [{ personal_status: "testing" }, [5]], [{ personal_status: "unknown" }, [5]], [{ set_role: "bridge" }, [5]], [{ set_role: null }, [5]]]);
  expect(at.all('[aria-pressed="true"]').map(box => box.textContent)).toEqual(["ώθηση", "μοτίβα", "ΕγκεκριμένοA", "ΆνοιγμαO"]);
  expect(at.text()).toContain("Forest▾");
});

test("it hears the track from the wave, a part or a passage; the keys it names are the ones that work now", async () => {
  await draw(); await rest();
  const caps = () => at.all("[data-keys]").map(box => box.dataset.keys);
  expect(caps()).toEqual(["Space", "1–5", "⇧1–5", "6–8", "J"]);
  const wave = at.get('[title="Κλικ για ακρόαση από εκεί"]');
  wave.rect = { x: 400, y: 0, width: 1034, height: 76 };
  await at.press(wave, { clientX: 917 });
  shown.onPick!(shown.chips[1], 1);
  await at.press(button("Αλλαγή")); await at.press(button("Ακρόαση"));
  expect(did).toEqual([["at", 5, 150], ["at", 5, 100.1], ["at", 5, 198], ["toggle", 5]]);
  // The strip draws by shares: each lands on a pixel.
  expect(shown.chips.map(one => Math.abs(one.start_s / 300 * 1034 % 1) < .02)).toEqual([true, true]);
  listen = { ...listen, id: 5 }; await draw();
  expect(at.all("[data-heard]")).toHaveLength(1);
  expect(button("Παύση")).toBeTruthy();

  loaded = true; listen = { ...listen, id: null }; await draw();
  expect([caps(), button("Εγκεκριμένο").textContent]).toEqual([["⌥1–5", "⌥⇧1–5", "⌥6–8", "J"], "Εγκεκριμένο⌥A"]);
  await draw({ ...T, missing: true } as Track);
  expect([button("Ακρόαση").hasAttribute("disabled"), !!shown.onPick, !!button("Αλλαγή")]).toEqual([true, false, false]);
});
