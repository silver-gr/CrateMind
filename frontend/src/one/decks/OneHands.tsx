/** Bank, pads, loop and effect, in the box of `deckCells(…).hands`. */
import { FX_TITLE, FxButton, NEEDS_BPM } from "../../components/FxRackRow";
import { Tip } from "../../components/ui/tooltip";
import { padBankMenuEntries } from "../../lib/bankPads";
import { useDeckFace } from "../../lib/deckFace";
import { loopText } from "../../lib/deckFacts";
import { deckBeatsIndex, deckSlider, saveFxRackNow, setAmount, setBeats, setSlider } from "../../lib/fxRack";
import { beatsLabel, beatsNote, beatsValue, needsBpm, presetById } from "../../lib/fxRack/presets";
import { SLIDER_STEP, sliderAt, sliderText, sliderX } from "../../lib/fxRack/slider";
import type { FxSlider } from "../../lib/fxRack/types";
import { PAD_BANK_LABEL, setPadBank, usePadBank, type PadBank } from "../../lib/padBank";
import type { DeckId } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import type { Track } from "../../lib/types";
import { Fit, WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { deckCells, place, type DeckCells } from "./cells";
import { EffectList, Fill, Hard, passFocus, useFx, useFxOff } from "./controls";
import { OnePads } from "./OnePads";
import { sendDeck, usePitchOff } from "./playback";

export function OneHands({ deck, track }: { deck: DeckId; track: Track }) {
  const cells = deckCells(useOneLayout(), deck).hands!;
  return (
    <div className="contents" onPointerDownCapture={passFocus} onMouseDown={passFocus}>
      <Bank deck={deck} box={cells.bank} />
      <OnePads deck={deck} track={track} boxes={cells.pads} />
      <span aria-hidden className="absolute bg-cm-border" style={place(cells.loopLine)} />
      <Loop deck={deck} cells={cells} />
      <span aria-hidden className="absolute bg-cm-border" style={place(cells.fxLine)} />
      <Effect deck={deck} track={track} cells={cells} />
    </div>
  );
}

type Cells = NonNullable<DeckCells["hands"]>;

/** Today's names; the menu's own «Βαθμολόγηση» is wider than its place. */
const BANK: Record<PadBank, string> = { ...PAD_BANK_LABEL, tag: "Βαθμοί" };

function Bank({ deck, box }: { deck: DeckId; box: Box }) {
  const bank = usePadBank(deck);
  return (
    <WordMenu entries={() => padBankMenuEntries(bank, next => setPadBank(deck, next))} back={activePane}>
      <button type="button" aria-label={`Ομάδα pads του Deck ${deck}: ${PAD_BANK_LABEL[bank]}`} className="one-word one-bank absolute" style={{ ...place(box), top: box.y + (box.h - 28) / 2, height: 28 }}>
        <Fit text={BANK[bank]} /><Fit text="▾" className="text-cm-faint" />
      </button>
    </WordMenu>
  );
}

function Loop({ deck, cells }: { deck: DeckId; cells: Cells }) {
  const error = useDeckFace(deck, face => face?.error ?? null), why = usePitchOff(deck) ?? error;
  const text = loopText(useDeckFace(deck, face => face?.loopBeats ?? 4)), on = useDeckFace(deck, face => face?.looping ?? false);
  return <>
    <Hard box={cells.half} text="÷2" why={why} tip="Μισό μήκος loop" aria-label={`Μισό μήκος loop, Deck ${deck}`} onClick={() => sendDeck(deck, "loop-half")} />
    <Hard box={cells.loop} text={text} why={why} aria-pressed={on} tip={on ? "Τρέχει loop · πάτησε για έξοδο" : "Πάτησε για loop με αυτό το μήκος, σε beats"}
      aria-label={`${text}, Deck ${deck}`} onClick={() => sendDeck(deck, "loop-toggle")} />
    <Hard box={cells.double} text="×2" why={why} tip="Διπλό μήκος loop" aria-label={`Διπλό μήκος loop, Deck ${deck}`} onClick={() => sendDeck(deck, "loop-double")} />
  </>;
}

function Effect({ deck, track, cells }: { deck: DeckId; track: Track; cells: Cells }) {
  const why = useFxOff(deck), preset = presetById(useFx(deck, fx => fx.preset));
  const on = useFx(deck, fx => fx.on), held = useFx(deck, fx => fx.held), releasing = useFx(deck, fx => fx.releasing);
  // One that runs can always be turned off.
  const blocked = !on && !!preset && needsBpm(preset) && effectiveBpm(track) == null;
  return <>
    <div className="absolute" style={place(cells.fx)}>
      <FxButton deck={deck} on={on} held={held} releasing={releasing} disabled={!!why || blocked} className="one-hard one-press size-full"
        title={why ?? (blocked ? NEEDS_BPM : releasing ? "Σβήνει στην επόμενη φράση" : FX_TITLE)} />
    </div>
    <EffectList deck={deck} track={track} box={cells.list} mirrored={deck === "B"} />
    {preset?.slider?.place === "stepper" ? <Own key={preset.id} deck={deck} slider={preset.slider} box={cells.beats} on={on} why={why} /> : <Beats deck={deck} box={cells.beats} why={why} />}
    <Wet deck={deck} box={cells.wet} on={on} why={why} />
  </>;
}

/** The next length, and after the last one the first. */
function Beats({ deck, box, why }: { deck: DeckId; box: Box; why: string | null }) {
  const preset = presetById(useFx(deck, fx => fx.preset)), index = useFx(deck, deckBeatsIndex);
  const value = preset ? beatsValue(preset, index) : null, label = value === null ? "—" : beatsLabel(value);
  const name = value === null ? "Αυτό το εφέ δεν έχει beats" : `Beats εφέ: ${label} (${beatsNote(value)})`, off = !!why || value === null;
  return (
    <Tip text={name} off={off}>
      <button type="button" disabled={off} aria-label={name} title={off ? why ?? name : undefined} onClick={() => setBeats(deck, (index + 1) % preset!.beats!.options.length)}
        className="one-word one-beats absolute font-mono" style={{ ...place(box), top: box.y + (box.h - 28) / 2, height: 28 }}><Fit text={label} /></button>
    </Tip>
  );
}

/** An effect without a length has a slider of its own in that place. */
function Own({ deck, slider, box, on, why }: { deck: DeckId; slider: FxSlider; box: Box; on: boolean; why: string | null }) {
  const at = useFx(deck, deckSlider), text = sliderText(slider, at);
  return (
    <div data-one-slider className="contents">
      <Fill box={box} on={on} text={text.short} value={sliderX(slider, at)} step={SLIDER_STEP} why={why} title={slider.line} onChange={x => setSlider(deck, sliderAt(slider, x))}
        onValueCommit={saveFxRackNow} onDoubleClick={() => setSlider(deck, 0)} aria-label={`${slider.name}, Deck ${deck}`} aria-valuetext={text.full} />
    </div>
  );
}

function Wet({ deck, box, on, why }: { deck: DeckId; box: Box; on: boolean; why: string | null }) {
  const amount = useFx(deck, fx => fx.amount), percent = Math.round(amount * 100);
  return <Fill box={box} on={on} text={`WET ${percent}`} value={amount} why={why} onChange={value => setAmount(deck, value)} onValueCommit={saveFxRackNow}
    aria-label={`Ποσότητα εφέ, Deck ${deck}`} aria-valuetext={`${percent}%`} />;
}
