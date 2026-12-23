/**
 * Both channels and the crossfader, in the box of `mixerCells(…)`: with the mouse today's knobs, faders and meters; with a controller
 * only what they stand at, and one place per deck for its effect. Every knob, fader and bar reads its own value, so a move draws that
 * one alone.
 */
import type { CSSProperties, ReactNode } from "react";
import { eqText, filterText, lowText, trimText } from "../../components/DeckDock";
import { Knob } from "../../components/ui/Knob";
import { cn } from "../../lib/cn";
import { FILTER_FX_ARIA, FILTER_FX_KNOB, filterFxChoice } from "../../lib/filterFx";
import { KNOB_ID } from "../../lib/knobFlash";
import { setCrossfader, setDeckEq, setDeckFilter, setDeckTrim, setMixerVolume, type DeckFx, type EqBand } from "../../lib/mixer";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { quantizeLabel } from "../../lib/quantize";
import type { Track } from "../../lib/types";
import { Word } from "../blocks/word";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { mixerCells, place } from "./cells";
import { beatsText, EffectList, Fader, letGo, useFx, useMix } from "./controls";
import { OneMeter } from "./OneMeter";
import { LONE_WHY, useLone } from "./playback";

const DECKS = ["A", "B"] as const;
type Cells<M> = Extract<ReturnType<typeof mixerCells>, { mode: M }>;

export function OneMixer() {
  const cells = mixerCells(useOneLayout());
  return cells.mode === "mouse" ? <Mouse cells={cells} /> : <Hands cells={cells} />;
}

/** One deck's half, without a box of its own. */
const Side = ({ deck, children }: { deck: DeckId; children: ReactNode }) => (
  <div role="group" aria-label={`Mixer Deck ${deck}`} className="contents" style={{ "--deck": deck === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" } as CSSProperties}>{children}</div>
);

interface Turn { name: string; id(deck: DeckId): string; of(fx: DeckFx): number; set(deck: DeckId, value: number): void; text(value: number): string }
const eq = (band: EqBand, name: string, text = eqText): Turn => ({ name, text, id: deck => KNOB_ID.eq(deck, band), of: fx => fx.eq[band], set: (deck, value) => setDeckEq(deck, band, value) });
/** From the top, as in `cells`. */
const TURNS: readonly Turn[] = [
  { name: "TRIM", id: KNOB_ID.trim, of: fx => fx.trim, set: setDeckTrim, text: trimText },
  eq("hi", "HIGH"), eq("mid", "MID"), eq("lo", "LOW", lowText),
  { name: "FILTER", id: KNOB_ID.filter, of: fx => fx.filter, set: setDeckFilter, text: filterText },
];

/** «FILTER με εφέ»: the knob's name says which effect comes with it. */
function useNames(turn: Turn, deck: DeckId): { name: string; spoken?: string } {
  const choice = filterFxChoice(usePref(deck === "A" ? "filterFxA" : "filterFxB")[0]);
  return turn.name === "FILTER" ? { name: FILTER_FX_KNOB[choice], spoken: FILTER_FX_ARIA[choice] } : turn;
}

// ---- With the mouse --------------------------------------------------------------------------------------------------------

function Mouse({ cells }: { cells: Cells<"mouse"> }) {
  const lone = useLone("A") ? LONE_WHY : null;
  return <>
    {DECKS.map(deck => (
      <Side key={deck} deck={deck}>
        {TURNS.map((turn, i) => <OneKnob key={turn.name} deck={deck} turn={turn} box={cells[deck].knobs[i]} why={deck === "A" ? lone : null} />)}
        <OneMeter deck={deck} box={cells[deck].meter} />
        <Volume deck={deck} box={cells[deck].fader} why={deck === "A" ? lone : null} />
      </Side>
    ))}
    <span aria-hidden className="one-letter text-cm-deck-a" style={place(cells.letterA)}>A</span>
    <Crossfader box={cells.cross} lone={lone} />
    <span aria-hidden className="one-letter text-cm-deck-b" style={place(cells.letterB)}>B</span>
    <Quantize box={cells.quantize} />
  </>;
}

/** A letter of a knob's name (components/ui/Knob.tsx): 13 px of the mono face, drawn a little together. */
const LETTER = 13 * (0.6 - 0.03);

function OneKnob({ deck, turn, box, why }: { deck: DeckId; turn: Turn; box: Box; why: string | null }) {
  const { name, spoken } = useNames(turn, deck);
  return (
    // Its name begins on a whole pixel: centred it would not.
    <div className="one-knob absolute" style={{ ...place(box), "--name": `${Math.round((box.w - name.length * LETTER) / 2)}px` } as CSSProperties} title={why ?? undefined}>
      <div inert={!!why} className={cn(why && "opacity-40")} onPointerUp={letGo}>
        <Knob label={name} ariaLabel={spoken} controlId={turn.id(deck)} value={useMix(mixer => turn.of(mixer.fx[deck]))} valueText={turn.text} labelClassName="w-full" onChange={value => turn.set(deck, value)} />
      </div>
    </div>
  );
}

/** The marks beside a fader, from the middle of the cap's highest place to that of its lowest. */
const MARKS = [0, 1, 2, 3, 4, 5, 6];
const CAP = 18;

function Volume({ deck, box, why }: { deck: DeckId; box: Box; why: string | null }) {
  const volume = useMix(mixer => mixer.volume[deck]);
  return (
    <div className="absolute" style={place(box)}>
      {MARKS.map(i => <span key={i} aria-hidden className="absolute left-px h-px w-[7px] bg-cm-border-hi" style={{ top: CAP / 2 + Math.round(i * (box.h - CAP) / 6) }} />)}
      <Fader orientation="vertical" className="one-fader cm-fader" way={box.h} cap={CAP} value={volume} why={why} onChange={value => setMixerVolume(deck, value)}
        aria-label={`Ένταση Deck ${deck}`} aria-valuetext={`${Math.round(volume * 100)}%`} />
    </div>
  );
}

function Crossfader({ box, lone }: { box: Box; lone: string | null }) {
  const value = useMix(mixer => mixer.crossfader), off = usePref("crossfaderCurve")[0] === "off";
  return (
    <div className="absolute" style={place(box)}>
      <Fader className="one-fader one-cross cm-fader cm-fader-bipolar" way={box.w} cap={20} value={value} min={-1} why={off ? "Ο crossfader είναι ανενεργός (Ρυθμίσεις › Decks)" : lone} onChange={setCrossfader}
        onDoubleClick={() => { if (!off && !lone) setCrossfader(0); }} aria-label="Crossfader" aria-valuetext={off ? "Ανενεργός" : value.toFixed(2)} />
    </div>
  );
}

function Quantize({ box }: { box: Box }) {
  const [on, setOn] = usePref("quantize");
  return <Word small text="Quantize" on={on} aria-pressed={on} title={quantizeLabel(on)} className="absolute pl-4" style={place(box)} onClick={() => setOn(!on)}>Quantize</Word>;
}

// ---- With a controller: it only shows ----------------------------------------------------------------------------------------

function Hands({ cells }: { cells: Cells<"hands"> }) {
  const { slots } = usePlayer(), x = useMix(mixer => mixer.crossfader), { line } = cells.cross;
  return <>
    {DECKS.map(deck => {
      const { reads, meter, effect, amount } = cells[deck], { track } = slots[deck];
      return (
        <Side key={deck} deck={deck}>
          {TURNS.map((turn, i) => <Read key={turn.name} deck={deck} turn={turn} box={reads[i]} />)}
          <Read deck={deck} box={reads[5]} />
          <OneMeter deck={deck} box={meter} />
          {track && <Effect deck={deck} track={track} list={effect} amount={amount} />}
        </Side>
      );
    })}
    <div role="img" aria-label={`Crossfader: ${x.toFixed(2)}`} className="absolute" style={place(cells.cross)}>
      <span className="absolute bg-cm-contrast/10" style={place(line)} />
      <span className="absolute inset-y-0 w-[3px] bg-cm-text" style={{ left: Math.round((x + 1) / 2 * (line.w - 3)) }} />
    </div>
  </>;
}

/** A knob's name and its way from the middle; without a `turn` the volume, from the left. */
function Read({ deck, turn, box }: { deck: DeckId; turn?: Turn; box: Cells<"hands">["A"]["reads"][number] }) {
  const { name } = useNames(turn ?? VOLUME, deck), value = useMix(mixer => turn ? turn.of(mixer.fx[deck]) : mixer.volume[deck]);
  const text = turn ? turn.text(value) : `${Math.round(value * 100)}%`, off = !!turn && Math.abs(value) > 0.02;
  const mid = box.bar.w / 2, from = Math.round(mid + Math.min(value, 0) * mid), to = Math.round(mid + Math.max(value, 0) * mid);
  const at = !turn ? { left: 0, width: Math.round(value * box.bar.w) } : off ? { left: from, width: to - from } : { left: mid - 1, width: 2 };
  return (
    <div role="img" aria-label={`${name}, Deck ${deck}: ${text}`} className="absolute" style={place(box)}>
      <span className={cn("one-read absolute font-mono", off ? "text-cm-text" : "text-cm-faint")} style={place(box.name)}>{name}</span>
      <span className="absolute overflow-hidden rounded-[1px] bg-cm-contrast/10" style={place(box.bar)}>
        <span data-bar className={cn("absolute inset-y-0", turn && !off ? "bg-cm-contrast/30" : text === lowText(-1) ? "bg-cm-rose" : "bg-(--deck)")} style={at} />
      </span>
    </div>
  );
}
const VOLUME = { name: "VOL" } as Turn;

/** The effect under what a knob did: its name, which opens the list, its beats and its amount. */
function Effect({ deck, track, list, amount }: { deck: DeckId; track: Track; list: Box; amount: Box }) {
  const on = useFx(deck, fx => fx.on), text = useFx(deck, fx => `${beatsText(fx)} · ${Math.round(fx.amount * 100)}%`);
  return <>
    <EffectList deck={deck} track={track} box={list} mirrored className={cn("one-fx-low", on && "one-fx-on")} />
    <div data-one-amount className={cn("one-amount absolute truncate font-mono", on ? "text-(--deck)" : "text-cm-muted")} style={place(amount)}>{text}</div>
  </>;
}
