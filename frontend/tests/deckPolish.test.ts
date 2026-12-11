import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const pads = read("../src/components/CuePads.tsx");
const player = read("../src/components/MiniPlayer.tsx");
const dock = read("../src/components/DeckDock.tsx");
const pitch = read("../src/components/PitchStrip.tsx");
const css = read("../src/index.css") + read("../src/styles/deck.css");

describe("deck hardware look", () => {
  test("two decks round off their inner top corner beside the mixer, which draws no side borders", () => {
    expect(player).toContain('"rounded-tl-xl rounded-tr-2xl border-l pl-7 pr-4"');
    expect(player).toContain('"rounded-tr-xl rounded-tl-2xl border-r pr-7 pl-4"');
    // The same 12 px between the columns and 16 px outer inset at every window width. The stack (the rows over the pads) is
    // 380 px at most, the pads' full width, and it is the cover that takes what the others leave (DeckHeader).
    expect(player).toContain('twoDeck ? "items-stretch gap-3" :');
    expect(player).toContain('"@container/deckinfo flex h-full min-h-0 min-w-[150px] max-w-[380px] flex-[1_1_0%] flex-col justify-center gap-2"');
    // The pad box fills the stack's width and is 141 px high at most, the wide dock's full size (208 - 1 - 16 - 50): it never
    // grows with the dock, and gives up height only in a dock too short for the rows over it. No 25 px inset any more.
    expect(player).toContain('className={cn(twoDeck && "aspect-[4/3] h-auto max-h-[141px] w-full min-w-0 max-w-none flex-[0_1_auto] self-auto")}');
    expect(player).not.toContain("py-[25px]");
    // BPM and key are in the facts row: the two-deck dock passes only the error or loading sign.
    expect(player).toContain("status={deckStatus}");
    expect(player).not.toContain("tempo={bpmKey}");
    expect(dock).not.toMatch(/cm-mixer-enter[^"]*border-x/);
  });

  test("«Q» stands with the lanes' small buttons in the facts row's centre cell, and in the mixer only while that row has none", () => {
    const slot = read("../src/components/DeckViewSlot.tsx");
    const centre = slot.slice(slot.indexOf("const centre = ("), slot.indexOf("{centre}"));
    // After the fold and view toggles, in the row that every mode but compact shows.
    const order = ['mode !== "compact"', 'aria-label="Έντονο beatgrid"', "data-quantize", 'aria-pressed={quantize}', "onClick={() => setQuantize(!quantize)}>Q</button>", "<TooltipContent side={tipSide}>{quantizeLabel(quantize)}</TooltipContent>"].map(part => centre.indexOf(part));
    expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
    expect(slot).toContain('const [quantize, setQuantize] = usePref("quantize");');
    // The mixer's chip reads the facts row's mode and draws nothing while the row holds the button.
    const chip = dock.slice(dock.indexOf("function QuantizeChip"), dock.indexOf("function MixerStrip"));
    expect(chip).toContain('const { mode } = useDeckView("A");');
    expect(chip).toContain('if (mode === "full" || mode === "headers") return null;');
    // One text for both places.
    expect(chip).toContain("quantizeLabel(on)");
    expect(read("../src/lib/glossary.ts")).toContain("Πάτα «Q» κάτω από τις κυματομορφές");
  });
  test("toasts stand in the bottom right corner, above the dock, each against the right edge", () => {
    const shell = read("../src/components/layout/AppShell.tsx");
    const toaster = shell.slice(shell.indexOf("<Toaster"), shell.indexOf("toastOptions"));
    expect(toaster).toContain('position="bottom-right"');
    // 16 px from the right edge, and clear of the nav bar while it is pinned there.
    expect(toaster).toContain("offset={{ bottom: toastBottom, right: toastRight }}");
    // Over the dock where it reaches the right edge; where the right panel's column runs down beside it, in the
    // window's own corner, as wide as anywhere else (capped to that column, a toast with an action broke into five lines).
    // Under the Settings window or the command palette the dock is dimmed: the window's own corner, 16 px each way.
    expect(shell).toContain("const windowOpen = useAnyWindowOpen();");
    expect(shell).toContain("const toastBottom = rightDown || windowOpen ? 16 : totalHeight + 16 + nav.lift;");
    expect(shell).toContain("const toastRight = windowOpen ? 16 : 16 + nav.right;");
    expect(shell).not.toContain("toastCap");
    // A loading toast's spinner is the app's ring, in an icon box of its own (sonner's loader hung on the toast's corner).
    expect(shell).toContain('icons={{ loading: <StatusMark size={16} status="running" srText="" /> }}');
    expect(shell).toContain('icon: "relative flex size-5 shrink-0 items-center justify-center",');
    // The toaster is 820 px wide; a toast stops at the cap unless it asks for more (the deck-restore question does).
    expect(toaster).toContain('"--width": "min(820px, calc(100vw - 2rem))", "--cm-toast-cap": "560px"');
    expect(shell).toContain('"cm-toast glass-strong backdrop-blur-[4px] ml-auto flex w-fit max-w-[min(var(--cm-toast-cap),100%)]');
    expect(read("../src/lib/useDeckRescue.ts")).toContain('className: "cm-toast-ask max-w-full! [&_[data-icon]]:size-10!",');
    expect(shell).not.toContain("bottom-center");
  });
  test("the mixer is 250 px: a full-height knob column per deck outside, the headphone row, the channels and a short crossfader between", () => {
    expect(dock).toContain('"cm-mixer-enter relative z-10 grid w-[250px] shrink-0 grid-cols-[46px_minmax(0,1fr)_46px] grid-rows-[auto_minmax(0,1fr)_auto] gap-x-1 gap-y-1 px-1.5 py-1"');
    const mixer = dock.slice(dock.indexOf("function MixerStrip"));
    const order = ['<KnobColumn deck="A" area="[grid-area:1/1/4/2]" />', 'label="CUE GAIN"', "<QuantizeChip />", 'label="CUE MIX"', '<Channel deck="A"', '<Channel deck="B"', 'aria-label="Crossfader"', '<KnobColumn deck="B" area="[grid-area:1/3/4/4]" />'].map(part => mixer.indexOf(part));
    expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
    // The knob columns run the mixer's three rows; the crossfader sits only in the middle column, under the faders, with no «A» / «B».
    expect(mixer).toContain("[grid-area:1/2] [--cm-knob:21px]");
    expect(mixer).toContain("[grid-area:2/2]");
    expect(mixer).toContain("flex h-5 items-center px-1 [grid-area:3/2]");
    expect(mixer).not.toContain('text-cm-deck-a">A<');
    expect(mixer).not.toContain('text-cm-deck-b">B<');
    // Top to bottom: TRIM, HIGH, MID, LOW, FILTER.
    const column = dock.slice(dock.indexOf("function KnobColumn"), dock.indexOf("function Channel"));
    const knobs = ['label="TRIM"', 'label="HIGH"', 'label="MID"', 'label="LOW"', 'label={FILTER_FX_KNOB[filterFx]}'].map(part => column.indexOf(part));
    expect(knobs.every((at, i) => at > -1 && (i === 0 || at > knobs[i - 1]))).toBe(true);
    // Outer edge to centre: the VU, its free 16 px, the fader. Room only: no button is drawn before the headphone output exists.
    const channel = dock.slice(dock.indexOf("function Channel"), dock.indexOf("function QuantizeChip"));
    const parts = ["<VuMeter", "data-pfl-space", "<VolumeFader"].map(part => channel.indexOf(part));
    expect(parts.every((at, i) => at > -1 && (i === 0 || at > parts[i - 1]))).toBe(true);
    expect(channel).toContain('<span aria-hidden data-pfl-space className="h-4 w-6 shrink-0" />');
    expect(dock).not.toContain("Στα ακουστικά\"");
  });

  test("five knobs fill the column: a row is the knob plus 9 px, the knob at most 36 px (every height the dock now has); 21 px headphone knobs, a 36 px WET", () => {
    const column = dock.slice(dock.indexOf("function KnobColumn"), dock.indexOf("function Channel"));
    expect(column).toContain("[container-type:size] [--cm-knob:clamp(16px,calc((100cqh-45px)/5),36px)]");
    expect(column).toContain('const label = "-mt-[3px] -mb-px text-legend leading-[13px] [@container(max-height:130px)]:hidden";');
    // The headphone knobs' names are the same 10 px, and a value pill keeps its own 13 px whatever the name's size.
    expect(dock.match(/labelClassName="-mt-\[3px\] text-legend leading-\[13px\]"/g)).toHaveLength(2);
    expect(read("../src/components/ui/Knob.tsx")).toContain("px-[3px] text-ui leading-none tracking-[-0.03em] tabular-nums");
    expect(column.match(/labelClassName=\{label\}/g)).toHaveLength(5);
    expect(column).toContain("w-[46px]");
    expect(dock).toContain('<div className="flex items-center justify-between [grid-area:1/2] [--cm-knob:21px]">');
    expect(read("../src/components/FxRackRow.tsx")).toContain('"shrink-0 [--cm-knob:36px]"');
    const knob = read("../src/components/ui/Knob.tsx");
    expect(knob).toContain("font-mono text-ui font-semibold leading-none");
    expect(knob).toContain("flex h-4 -translate-x-1/2");
  });

  test("empty pads show only their number, and the settings icon appears on hover or focus", () => {
    expect(pads).not.toContain("—:—");
    expect(pads).toContain("group-hover/pad:opacity-100");
    expect(pads).toContain("focus-visible:opacity-100");
    expect(pads).toContain("[@media(hover:none)]:opacity-100");
  });

  test("faders share one cap style; bipolar ones drop the fill, and keyboard focus stays visible", () => {
    expect(dock).toContain('"cm-fader cursor-pointer"');
    expect(dock).toContain("cm-fader-bipolar");
    expect(pitch).toContain("cm-fader cm-fader-bipolar");
    // The strip has no vertical padding of its own and 4 px gaps, so the fader gets every pixel the dock leaves.
    expect(pitch).toContain('className={cn("flex h-full w-12 shrink-0 flex-col items-center gap-1", className)}');
    // The pitch strip, top to bottom: KEY, the range, the fader (all the height the others leave), the readout, the bend buttons.
    const strip = ['aria-label={`Key lock, Deck ${deck}`}', "±{Math.round(fx.range * 100)}%", 'className="cm-fader cm-fader-bipolar min-h-0 flex-1', "{pitchText}</span>", "<BendButton deck={deck} dir={-1}", "<BendButton deck={deck} dir={1}"].map(part => pitch.indexOf(part, pitch.indexOf("export function PitchStrip")));
    expect(strip.every((at, i) => at > -1 && (i === 0 || at > strip[i - 1]))).toBe(true);
    expect(css).toContain('.cm-fader-bipolar [data-slot="slider-range"] { background: transparent; }');
    expect(css).toContain('.cm-fader [data-slot="slider-thumb"]:focus-visible { outline: 2px solid var(--cm-cyan);');
  });

  test("deck colour runs through the mixer: knob arcs, fader caps and crossfader ends", () => {
    expect(read("../src/components/ui/Knob.tsx")).toContain("stroke-[var(--deck,var(--cm-cyan))]");
    expect(css).toContain("var(--deck, var(--cm-cyan))");
    expect(dock).toContain("cm-fader-xfade");
    expect(dock).toContain('"--deck"');
  });
});
