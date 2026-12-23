// The scrolling wave draws for two hosts: with `view` its playhead's place and its zoom are the host's own, without it they are the two
// preferences of today's decks (src/components/DeckScrollWaveform.tsx).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { DeckScrollWaveform, type LaneView } from "../src/components/DeckScrollWaveform";
import { playheadShare, viewPxPerSec, zoomByWheel } from "../src/lib/deckScroll";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { onePage } from "./onePage";

const at = onePage();
const realFetch = globalThis.fetch;
beforeEach(() => { resetPrefs(); globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; resetPrefs(); });

const drawRef = { current: null };
async function lane(view?: LaneView) {
  const seeks: number[] = [];
  await at.render(<DeckScrollWaveform trackId={1} bpm={120} grid={null} cues={[]} drawRef={drawRef} edge="top" view={view} onScrub={() => {}} onScrubHold={() => {}}
    getPlayback={() => ({ position: 100, rate: 1, playing: false, cueing: true })} onSeek={seconds => seeks.push(seconds)} />);
  const box = at.get("[data-deck-scroll-waveform]");
  box.rect = { x: 0, y: 0, width: 900, height: 100 };
  await at.measured(box);
  return { box, seeks };
}

test("with a view the wheel tells its host and leaves today's zoom alone, and a click counts from the host's playhead", async () => {
  const zooms: number[] = [];
  setPref("waveformPlayhead", "center"); setPref("waveformZoomBars", 16);
  const { box, seeks } = await lane({ playhead: "third", zoomBars: 8, onZoom: bars => zooms.push(bars) });
  await at.send(box, "wheel", { deltaY: 40, deltaMode: 0 });
  await at.send(box, "gesturestart"); await at.send(box, "gesturechange", { scale: 2 });
  expect(zooms).toEqual([zoomByWheel(8, 40), 4]);
  expect(getPref("waveformZoomBars")).toBe(16);
  await at.press(box, { clientX: 300 });
  await at.press(box, { clientX: 390 });
  expect(seeks[0]).toBeCloseTo(100, 6);
  expect(seeks[1]).toBeCloseTo(100 + 90 / viewPxPerSec(900, 8, 120), 6);
});

test("without one both are read and written as before", async () => {
  setPref("waveformPlayhead", "quarter"); setPref("waveformZoomBars", 16);
  const { box, seeks } = await lane();
  await at.press(box, { clientX: 900 * playheadShare("quarter") + 45 });
  expect(seeks[0]).toBeCloseTo(100 + 45 / viewPxPerSec(900, 16, 120), 6);
  await at.send(box, "wheel", { deltaY: 40, deltaMode: 0 });
  expect(getPref("waveformZoomBars")).toBe(zoomByWheel(16, 40));
  // The next step counts from there.
  await at.send(box, "wheel", { deltaY: 40, deltaMode: 0 });
  expect(getPref("waveformZoomBars")).toBeCloseTo(zoomByWheel(zoomByWheel(16, 40), 40), 6);
});
