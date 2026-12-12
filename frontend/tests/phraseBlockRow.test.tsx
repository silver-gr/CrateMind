// «Γραμμή φράσεων»: the row of phrase blocks under each deck's seek overview (components/PhraseBlockRow.tsx), and a click on
// a block (lib/phraseBlockSeek.ts). Hand-built structures on a 150 BPM grid; no DOM, no audio.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BLOCKS_MISSING_TEXT, PhraseBlockRowView, type PhraseBlockRowProps } from "../src/components/PhraseBlockRow";
import { buildBeatGrid } from "../src/lib/beatGrid";
import { PHRASE_BLOCKS_HEIGHT } from "../src/lib/deckView";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { blockLabels, phraseBlocks, type PhraseBlocks } from "../src/lib/phraseBlocks";
import { seekToBlock } from "../src/lib/phraseBlockSeek";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { cueJump, quantizeGrid } from "../src/lib/quantize";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// 150 BPM: a bar is 1.6 s. Intro 16 bars, main 32, break 16, main 32, closing 8: 104 bars.
const grid = buildBeatGrid({ bpm: 150, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null }, null, null)!;
const BAR = 1.6;
const sec = (startBar: number, bars: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
const sections = [sec(0, 16, false), sec(16, 32, true), sec(48, 16, false), sec(64, 32, true), sec(96, 8, false)];
const phrases = Array.from({ length: 13 }, (_, i) => i * 8 * BAR);
const structure: Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases"> = { quality: 0.9, sections, anchors: [16 * BAR, 64 * BAR], phrases };
const DURATION = 104 * BAR;
const pb = phraseBlocks(structure, grid, DURATION)!;

const row = (props: Partial<PhraseBlockRowProps & { width: number }> = {}) => renderToString(
  <PhraseBlockRowView deck="A" pb={pb} duration={DURATION} active={-1} loading={false} missing={null} width={1240} {...props} />);
const buttons = (html: string) => html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
const textOf = (button: string) => button.replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "");

describe("the phrase block row", () => {
  test("one button per block, in time order, each placed by its share of the duration", () => {
    expect(pb.blocks.map(b => b.bars)).toEqual([16, 16, 16, 16, 16, 16, 8]);
    const html = row();
    const all = buttons(html);
    expect(all).toHaveLength(pb.blocks.length);
    expect(all[0]).toContain("left:0%");
    expect(all[1]).toContain(`left:${(16 / 104) * 100}%`);
    expect(all.every(b => b.includes('tabindex="-1"') && b.includes('type="button"'))).toBe(true);
    expect(html).toContain('role="group" aria-label="Φράσεις, Deck A"');
    // A part's first block is stronger, with the following blocks softer.
    expect(all[1]).toContain("var(--part)_18%");
    expect(all[2]).toContain("var(--part)_11%");
    expect(all[1]).toMatch(/--part:var\(--cm-part-groove\)/);
    expect(all[3]).toMatch(/--part:var\(--cm-part-break\)/);
  });

  test("its height is PHRASE_BLOCKS_HEIGHT, the 22 px the panel keeps for it", () => {
    expect(PHRASE_BLOCKS_HEIGHT).toBe(22);
    expect(row()).toContain(`height:${PHRASE_BLOCKS_HEIGHT}px`);
    expect(read("../src/components/PhraseBlockRow.tsx")).toContain("style={{ height: PHRASE_BLOCKS_HEIGHT }}");
  });

  test("labels follow the row's width: the names at 1,240 px, shorter or bars alone when narrower", () => {
    const wide = buttons(row()).map(textOf);
    const expected = blockLabels(pb, 1240, DURATION);
    expect(wide).toEqual(expected.map(l => (l.span === 1 ? l.text : "")));
    expect(wide[0]).toBe("Εισαγωγή 16");
    expect(wide[1]).toBe("Κύριο μέρος 16");
    expect(wide[2]).toBe("16");
    expect(wide[3]).toBe("Break 16");
    expect(wide[4]).toBe("Drop 16");
    const narrow = buttons(row({ width: 300 })).map(textOf);
    expect(narrow).toEqual(blockLabels(pb, 300, DURATION).map(l => (l.span === 1 ? l.text : "")));
    expect(narrow[0]).not.toBe("Εισαγωγή 16");
  });

  test("a name too wide for its part's first block runs over the part's next blocks as one label", () => {
    let width = 0, labels = blockLabels(pb, 0, DURATION);
    for (let w = 40; w <= 600 && !labels.some(l => l.span > 1); w += 2) { width = w; labels = blockLabels(pb, w, DURATION); }
    const at = labels.findIndex(l => l.span > 1);
    expect(at).toBeGreaterThan(-1);
    const html = row({ width });
    const all = buttons(html);
    expect(textOf(all[at])).toBe("");
    expect(textOf(all[at + 1])).toBe("");
    const label = html.match(/<span aria-hidden="true" data-phrase-label[^>]*>([^<]*)<\/span>/);
    expect(label?.[1]).toBe(labels[at].text);
    // Laid from the part's first block over the blocks it covers.
    const first = pb.blocks[at], last = pb.blocks[at + labels[at].span - 1];
    expect(html).toContain(`left:${(first.start_s / DURATION) * 100}%;width:calc(${(last.end_s / DURATION) * 100 - (first.start_s / DURATION) * 100}% - 1px)`);
    expect(html).toMatch(/data-phrase-label[^>]*pointer-events-none/);
  });

  test("the lit block follows `active`, with data-active and aria-current", () => {
    expect(row()).not.toContain("data-active");
    const all = buttons(row({ active: 3 }));
    expect(all.filter(b => b.includes("data-active"))).toHaveLength(1);
    expect(all[3]).toContain('aria-current="true"');
    expect(all[3]).toContain("var(--part)_35%");
    expect(all[3]).toContain("shadow-[inset_2px_0_var(--part),inset_0_0_0_1px_var(--part)]");
    expect(all[3]).toContain("text-cm-text");
    expect(buttons(row({ active: pb.blocks.length })).some(b => b.includes("data-active"))).toBe(false);
  });

  test("a block's tooltip and accessible name say the part, its place in the part, the length and the time", () => {
    const all = buttons(row());
    expect(all[2]).toContain('title="Κύριο μέρος · 16 bars · 0:51 · κλικ: πήγαινε εκεί"');
    expect(all[2]).toContain('aria-label="Κύριο μέρος, φράση 2 από 2, 16 bars, 0:51"');
    expect(all[6]).toContain('aria-label="Κλείσιμο, φράση 1 από 1, 8 bars, 2:33"');
  });

  test("an unsure structure: the row is faint and the tooltip says so", () => {
    const unsure: PhraseBlocks = { ...pb, unsure: true };
    const html = row({ pb: unsure });
    expect(html).toMatch(/data-phrase-blocks="A" class="[^"]*opacity-45/);
    expect(buttons(html)[0]).toContain("η δομή δεν είναι σίγουρη");
    expect(row()).not.toContain("opacity-45");
  });

  test("while the structure loads the row is empty; without blocks it says why, faintly", () => {
    const loading = row({ pb: null, loading: true });
    expect(buttons(loading)).toHaveLength(0);
    expect(loading).not.toContain(BLOCKS_MISSING_TEXT.structure);
    expect(loading).toContain(`height:${PHRASE_BLOCKS_HEIGHT}px`);
    expect(row({ pb: null, missing: "structure" })).toContain("χωρίς μετρημένη δομή");
    expect(row({ pb: null, missing: "grid" })).toContain("χρειάζεται beatgrid");
    expect(row({ pb: null, missing: "grid" })).toContain("text-cm-faint");
    expect(phraseBlocks(structure, { ...grid, estimated: true }, DURATION)).toBeNull();
  });

  test("DeckFacts hands the row its blocks and which is lit, never the time; only with the switch exactly on and not compact", () => {
    const facts = read("../src/components/DeckFacts.tsx");
    const tag = facts.slice(facts.indexOf("<PhraseBlockRow"), facts.indexOf("/>", facts.indexOf("<PhraseBlockRow")));
    expect(tag).toContain("pb={pb}");
    expect(tag).toContain("active={active}");
    expect(tag).not.toMatch(/\btime=/);
    expect(facts).toContain("{!compact && blocksPref === true && (");
    expect(facts).toContain("const pb = useMemo(() => phraseBlocks(structure, grid, duration), [structure, grid, duration]);");
    expect(read("../src/components/PhraseBlockRow.tsx")).toContain("export const PhraseBlockRow = memo(");
  });
});

describe("a click on a block", () => {
  let off: (() => void) | null = null;
  afterEach(() => { off?.(); off = null; setTransportOwner("A", null); setPref("quantize", DEFAULT_PREFS.quantize); });
  const mount = (over: Partial<DeckTransport> = {}) => {
    const seeks: number[] = [];
    const deck: DeckTransport = {
      trackId: 5, engine: null, media: null, onEngine: true, ready: true, playing: false, rate: 1, position: () => 40, duration: DURATION,
      grid, cues: [], bpm: 150, trackBpm: 150, play: () => {}, pause: () => {}, seekTo: s => { seeks.push(s); }, ...over,
    };
    off = registerDeckTransport("A", () => deck);
    return seeks;
  };
  const start = pb.blocks[2].start_s;

  test("a paused deck moves to the block's start (and stays paused: only a seek is made)", () => {
    setPref("quantize", true);
    const seeks = mount();
    expect(seekToBlock("A", start)).toBe(true);
    expect(seeks).toEqual([start]);
  });

  test("a playing deck with «Q» on and a trusted grid keeps its beat phase, measured from where the seek will land", () => {
    setPref("quantize", true);
    const engine = { landsAt: () => 5.16, positionAt: (t: number) => 40.3 + (t - 5) };
    const seeks = mount({ engine: engine as never, playing: true });
    seekToBlock("A", start);
    const from = engine.positionAt(engine.landsAt());
    expect(seeks).toEqual([cueJump(quantizeGrid(grid, 150)!, from, start, DURATION)]);
    expect(seeks[0]).not.toBe(start);
  });

  test("a playing deck with «Q» off jumps to the start at once", () => {
    setPref("quantize", false);
    const seeks = mount({ engine: { landsAt: () => 5, positionAt: () => 40.3 } as never, playing: true });
    seekToBlock("A", start);
    expect(seeks).toEqual([start]);
  });

  test("an element fallback is measured from its position", () => {
    setPref("quantize", true);
    let asked = 0;
    const seeks = mount({ onEngine: false, playing: true, engine: { landsAt: () => { throw new Error("not the engine"); }, positionAt: () => 0 } as never, position: () => { asked += 1; return 40.3; } });
    seekToBlock("A", start);
    expect(asked).toBe(1);
    expect(seeks).toEqual([cueJump(quantizeGrid(grid, 150)!, 40.3, start, DURATION)]);
  });

  test("no seek with a transition owner, a deck not ready, no track or no deck", () => {
    let seeks = mount();
    setTransportOwner("A", "transition");
    expect(seekToBlock("A", start)).toBe(false);
    setTransportOwner("A", null);
    off?.();
    seeks = mount({ ready: false });
    expect(seekToBlock("A", start)).toBe(false);
    off?.();
    seeks = mount({ trackId: null });
    expect(seekToBlock("A", start)).toBe(false);
    expect(seeks).toEqual([]);
    off?.(); off = null;
    expect(seekToBlock("A", start)).toBe(false);
  });

  test("a Control-click is the deck menu's, and a mouse click keeps no focus", () => {
    const source = read("../src/components/PhraseBlockRow.tsx");
    expect(source).toContain("if (e.ctrlKey) return;");
    expect(source).toContain("if (e.detail > 0) e.currentTarget.blur();");
  });
});

test("a sustained change between Grooves is visible without renaming the part or moving its seek target", () => {
  const changed = phraseBlocks({ ...structure, sections: [
    sec(0, 16, false),
    { ...sec(16, 32, true), role: "groove", changes: [{ start_s: 32 * BAR, offset_beats: 64, role: "groove", kind: "high_down" }] },
    ...sections.slice(2),
  ] }, grid, DURATION)!;
  const all = buttons(row({ pb: changed }));
  expect(textOf(all[1])).toBe("Groove 16");
  expect(textOf(all[2])).toBe("Πρίμα ↓ 16");
  expect(all[2]).toContain('aria-label="Groove, Πρίμα ↓, φράση 1 από 1, 16 bars, 0:51"');
  expect(changed.blocks[2].name).toBe("Groove");
  expect(changed.blocks[2].start_s).toBe(pb.blocks[2].start_s);
});
