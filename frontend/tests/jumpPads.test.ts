import { afterEach, describe, expect, test } from "bun:test";
import { beatPhase, beatPosition, buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { JUMP_BARS, JUMP_BAR_LABELS, PART_JUMP_LABELS, PART_JUMP_TITLES, barJump, barJumps, partJumps, partLanding } from "../src/lib/jumpPads";
import { jumpPadLights, pressJumpPad } from "../src/lib/jumpPadActions";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { cueJump } from "../src/lib/quantize";
import type { StructureSection } from "../src/lib/trackStructure";

const straight = (period: number, anchor = 0, over: Partial<BeatGrid> = {}): BeatGrid =>
  ({ kind: "straight", anchor, period, estimated: false, overridden: false, ...over }) as BeatGrid;
/** 64 beats at 120 BPM, then 64 at 150 BPM: the tempo changes at 32 s. */
const twoTempos: BeatGrid = { kind: "list", times: [...Array.from({ length: 64 }, (_, i) => i * 0.5), ...Array.from({ length: 65 }, (_, i) => 32 + i * 0.4)], downIndex: 0, estimated: false, overridden: false };

describe("bar jumps", () => {
  test("the pads are back 32, 16, 8, 4 and forward 4, 8, 16, 32, with a label each", () => {
    expect([...JUMP_BARS]).toEqual([-32, -16, -8, -4, 4, 8, 16, 32]);
    expect(JUMP_BAR_LABELS).toEqual(["−32", "−16", "−8", "−4", "+4", "+8", "+16", "+32"]);
  });
  test("a jump moves whole bars on the grid and keeps the place inside the bar and the beat", () => {
    const g = straight(0.5, 0.1);
    const from = 60.33;
    const back = barJump(g, 120, from, -4, 300)!;
    expect(back).toBeCloseTo(from - 8, 9);
    expect(beatPhase(g, back)).toBeCloseTo(beatPhase(g, from), 9);
    expect((beatPosition(g, from) - beatPosition(g, back)) / 4).toBeCloseTo(4, 9);
    expect(barJump(g, 120, from, 32, 300)).toBeCloseTo(from + 64, 9);
  });
  test("it never passes the start or the end of the track: such a jump is null", () => {
    const g = straight(0.5);
    expect(barJump(g, 120, 5, -4, 100)).toBeNull();   // 8 s back from 0:05
    expect(barJump(g, 120, 8, -4, 100)).toBe(0);      // exactly to the start
    expect(barJump(g, 120, 95, 4, 100)).toBeNull();   // past the end
    expect(barJump(g, 120, 92, 4, 100)).toBeNull();   // on the very end: nothing left to play
    expect(barJump(g, 120, 91.9, 4, 100)).toBeCloseTo(99.9, 9);
    expect(barJumps(g, 120, 20, 100).map(t => t !== null)).toEqual([false, false, true, true, true, true, true, true]);
    expect(barJump(g, 120, NaN, 4, 100)).toBeNull();
    expect(barJump(g, 120, 10, 4, 0)).toBeNull();
  });
  test("a tempo change inside the jump is followed: 8 bars are 32 of the grid's own beats", () => {
    const from = 20.125; // beat 40.25, in the 120 BPM part
    const to = barJump(twoTempos, null, from, 8, 60)!;
    expect(beatPosition(twoTempos, to) - beatPosition(twoTempos, from)).toBeCloseTo(32, 9);
    expect(to).toBeCloseTo(32 + 8.25 * 0.4, 9); // beat 72.25 lies 8.25 beats into the 150 BPM part
    expect(barJump(twoTempos, null, to, -8, 60)).toBeCloseTo(from, 9);
  });
  test("a grid folded onto the deck's tempo (a stored 70 on a 140 BPM deck) gives 140 BPM bars", () => {
    const folded = buildBeatGrid({ bpm: 70, straight: true, anchor_s: 0, first_downbeat_index: null, beats: null }, 140, null)!;
    expect(barJump(folded, 140, 30, 4, 300)).toBeCloseTo(30 + 16 * 60 / 140, 9);
    const doubled = buildBeatGrid({ bpm: 280, straight: true, anchor_s: 0, first_downbeat_index: null, beats: null }, 140, null)!;
    expect(barJump(doubled, 140, 30, -4, 300)).toBeCloseTo(30 - 16 * 60 / 140, 9);
  });
  test("without a grid Sync would trust the bars come from the BPM; without a BPM there is no jump", () => {
    const estimate = buildBeatGrid(null, 128, 0.3)!; // tempo and entry cue only
    expect(estimate.estimated).toBe(true);
    expect(barJump(estimate, 128, 40, 4, 300)).toBeCloseTo(40 + 7.5, 9);
    expect(barJump(null, 128, 40, -8, 300)).toBeCloseTo(40 - 15, 9);
    // A stored steady grid that the deck's (manual) BPM contradicts says nothing: the BPM counts.
    expect(barJump(straight(0.6), 128, 40, 4, 300)).toBeCloseTo(47.5, 9);
    expect(barJump(null, null, 40, 4, 300)).toBeNull();
    expect(barJump(null, 0, 40, 4, 300)).toBeNull();
  });
});

const sec = (start_s: number, bass: boolean, kind?: string): StructureSection => ({ start_s, beats: 32, bass, level: bass ? 1 : 0.2, ...(kind ? { kind } : {}) });
// intro, main (first bass), break, build-up, drop, outro
const sections = [sec(0.2, false), sec(16, true), sec(48, false), sec(64, true, "buildup"), sec(80, true), sec(112, false)];

describe("part jumps (Shift)", () => {
  test("eight labels and titles", () => {
    expect(PART_JUMP_LABELS).toHaveLength(8);
    expect(PART_JUMP_TITLES).toHaveLength(8);
  });
  test("from inside the break: first bar, first bass, previous and next part, next drop, no next break, last drop, last part", () => {
    expect(partJumps(sections, null, 128, 50, 130)).toEqual([0.2, 16, 16, 64, 80, null, 80, 112]);
  });
  test("from the intro: nothing before it; the next drop is the first bass", () => {
    expect(partJumps(sections, null, 128, 10, 130)).toEqual([0.2, 16, null, 16, 16, 48, 80, 112]);
  });
  test("a part that starts within half a second ahead counts as the current one, so «next» moves on", () => {
    expect(partJumps(sections, null, 128, 15.8, 130)).toEqual([0.2, 16, 0.2, 48, 80, 48, 80, 112]);
  });
  test("with a trusted grid pad 1 is its first bar line; a point outside the track is no target", () => {
    const g = straight(0.5, 0.25);
    expect(partJumps(sections, g, 120, 50, 100)).toEqual([0.25, 16, 16, 64, 80, null, 80, null]);
    expect(partJumps(sections, twoTempos, null, 50, 130)[0]).toBe(0);
    expect(partJumps(sections, straight(0.5, 30.25), 120, 50, 130)[0]).toBeCloseTo(0.25, 9); // a downbeat marked mid-track
  });
  test("no measured sections: none of them", () => {
    for (const none of [null, undefined, []]) expect(partJumps(none, straight(0.5), 120, 50, 130)).toEqual(Array(8).fill(null));
  });
  test("a part jump lands as a cue does: quantized on a playing deck, on the point itself otherwise", () => {
    const g = straight(0.5);
    expect(partLanding(g, true, 10.2, 64, 130)).toBe(cueJump(g, 10.2, 64, 130));
    expect(partLanding(g, true, 10.2, 64, 130)).toBeCloseTo(64.2, 9);
    expect(partLanding(g, false, 10.2, 64, 130)).toBe(64);
    expect(partLanding(null, true, 10.2, 64, 130)).toBe(64);
  });
});

describe("jump pads on a deck", () => {
  let off = () => {};
  afterEach(() => { off(); setTransportOwner("A", null); });
  function mount(over: Partial<DeckTransport> = {}) {
    const seeks: number[] = [];
    const deck = {
      trackId: -77, engine: null, media: null, onEngine: false, ready: true, playing: false, rate: 1, position: () => 40, duration: 300,
      grid: straight(0.5), cues: [], bpm: 120, trackBpm: 120, play() {}, pause() {}, seekTo: (s: number) => { seeks.push(s); }, ...over,
    } as DeckTransport;
    off = registerDeckTransport("A", () => deck);
    return seeks;
  }
  test("a press seeks the deck; a jump that cannot be made does nothing and its light is off", () => {
    const seeks = mount();
    expect(jumpPadLights("A", false)).toEqual([false, true, true, true, true, true, true, true]); // 0:40 is 20 bars in
    expect(pressJumpPad("A", 0, false)).toBe(false);
    expect(pressJumpPad("A", 3, false)).toBe(true);
    expect(pressJumpPad("A", 7, false)).toBe(true);
    expect(seeks).toEqual([32, 104]);
  });
  test("a playing engine deck jumps from where the seek will land, not from where it is now", () => {
    const engine = { landsAt: () => 5.16, positionAt: (t: number) => 40 + (t - 5) };
    const seeks = mount({ engine: engine as never, onEngine: true, playing: true });
    expect(pressJumpPad("A", 4, false)).toBe(true);
    expect(seeks[0]).toBeCloseTo(48.16, 9);
  });
  test("refused while a transition owns the deck, with no track, and before the track is ready", () => {
    const seeks = mount();
    setTransportOwner("A", "mix");
    expect(pressJumpPad("A", 4, false)).toBe(false);
    expect(jumpPadLights("A", false)).toEqual(Array(8).fill(false));
    setTransportOwner("A", null);
    off(); mount({ ready: false });
    expect(pressJumpPad("A", 4, false)).toBe(false);
    off(); mount({ trackId: null });
    expect(pressJumpPad("A", 4, false)).toBe(false);
    off();
    expect(pressJumpPad("A", 4, false)).toBe(false); // no deck at all
    expect(jumpPadLights("B", true)).toEqual(Array(8).fill(false));
    expect(seeks).toEqual([]);
  });
  test("a looping deck: the bar pads are dark and keep the loop, a part jump is still a cue jump", () => {
    const engine = { loop: { start: 40, end: 48 }, landsAt: () => 5, positionAt: () => 44 };
    const seeks = mount({ engine: engine as never, onEngine: true, playing: true });
    expect(jumpPadLights("A", false)).toEqual(Array(8).fill(false));
    expect(pressJumpPad("A", 4, false)).toBe(false);
    expect(seeks).toEqual([]);
    engine.loop = null as never; // the loop let go: the bar pads work again
    expect(pressJumpPad("A", 4, false)).toBe(true);
    expect(seeks).toEqual([52]);
  });
  test("no BPM and no grid: nothing", () => {
    const seeks = mount({ grid: null, bpm: null });
    expect(jumpPadLights("A", false)).toEqual(Array(8).fill(false));
    expect(pressJumpPad("A", 4, false)).toBe(false);
    expect(seeks).toEqual([]);
  });
});
