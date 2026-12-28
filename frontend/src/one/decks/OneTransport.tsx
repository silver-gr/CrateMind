/** Play, CUE, SYNC and pitch, in the box of `deckCells(…).transport`. */
import { useEffect, useRef } from "react";
import { BendButton } from "../../components/PitchStrip";
import { TipWithKey } from "../../components/ui/KeyboardHint";
import { useDeckFace } from "../../lib/deckFace";
import { foldNote } from "../../lib/deckSync";
import { PauseFilled, Play } from "../../lib/icons";
import { faderRate, formatPitchPercent, getMixer, useSyncLock } from "../../lib/mixer";
import type { DeckId } from "../../lib/player";
import type { Track } from "../../lib/types";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { deckCells, place } from "./cells";
import { Fader, Hard, passFocus, useMix } from "./controls";
import { pitchDeck, sendDeck, useDeckPlaying, usePitchOff } from "./playback";

export function OneTransport({ deck }: { deck: DeckId; track: Track }) {
  const cells = deckCells(useOneLayout(), deck).transport!;
  const error = useDeckFace(deck, face => face?.error ?? null), why = usePitchOff(deck);
  const over = { className: "one-hard one-bend size-full", title: why ?? undefined };
  return (
    <div className="contents" onPointerDownCapture={passFocus} onMouseDown={passFocus}>
      <PlayButton deck={deck} box={cells.play} why={error} />
      <Cue deck={deck} box={cells.cue} why={error} />
      <Sync deck={deck} box={cells.sync} why={why ?? error} />
      <div className="absolute" style={place(cells.down)}><BendButton deck={deck} dir={-1} disabled={!!why} over={over} /></div>
      <Pitch deck={deck} box={cells.fader} why={why} />
      <div className="absolute" style={place(cells.up)}><BendButton deck={deck} dir={1} disabled={!!why} over={over} /></div>
    </div>
  );
}

interface Part { deck: DeckId; box: Box; why: string | null }

function PlayButton({ deck, box, why }: Part) {
  const playing = useDeckPlaying(deck);
  return (
    <Hard box={box} why={why} data-on={(playing && !why) || undefined} aria-label={`${playing ? "Παύση" : "Αναπαραγωγή"}, Deck ${deck}`} onClick={() => sendDeck(deck, "toggle")}
      tip={<TipWithKey shortcut="Διάστημα">Αναπαραγωγή / παύση στο deck που δέχεται τα πλήκτρα αναπαραγωγής</TipWithKey>}>
      {playing ? <PauseFilled className="size-4" /> : <Play className="size-4" />}
    </Hard>
  );
}

const CUE_TIP = "Σε παύση βάζει το cue εδώ ή, αν είσαι πάνω στο cue, παίζει όσο το κρατάς. Όταν παίζει, γυρνά στο cue και σταματά.";

/** The controller's button: held it plays from the cue, and whatever ends the hold lets it go. */
function Cue({ deck, box, why }: Part) {
  const held = useRef(false);
  const down = () => { if (!held.current) { held.current = true; sendDeck(deck, "cue"); } };
  const up = () => { if (held.current) { held.current = false; sendDeck(deck, "cue-release"); } };
  useEffect(() => {
    window.addEventListener("blur", up);
    return () => { window.removeEventListener("blur", up); up(); };
  }, [deck]);
  useEffect(() => { if (why) up(); }, [why]);
  const holds = (code: string) => code === "Space" || code === "Enter";
  return (
    <Hard box={box} text="CUE" why={why} tip={CUE_TIP} data-hold-key aria-label={`Cue, Deck ${deck}`} className="touch-none"
      onPointerDown={event => { if (event.button !== 0 || event.ctrlKey) return; event.currentTarget.setPointerCapture(event.pointerId); down(); }}
      onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onBlur={up}
      onKeyDown={event => { if (holds(event.code)) { event.preventDefault(); if (!event.repeat) down(); } }}
      onKeyUp={event => { if (holds(event.code)) { event.preventDefault(); up(); } }} />
  );
}

function Sync({ deck, box, why }: Part) {
  const on = useSyncLock() === deck, note = foldNote(useDeckFace(deck, face => face?.syncFold ?? 1)), { big } = useOneLayout();
  return (
    <Hard box={box} text={!note ? "SYNC" : big ? `SYNC ${note.label}` : note.label} why={why} aria-pressed={on} aria-label={`Sync Deck ${deck}${note ? ` ${note.label}` : ""}`}
      tip={note ? note.title : "Sync: κλειδώνει tempo και beats στο άλλο deck. Ξαναπάτα για να το αφήσεις."} onClick={() => sendDeck(deck, "sync")} />
  );
}

function Pitch({ deck, box, why }: Part) {
  const pitch = useMix(mixer => mixer.fx[deck].pitch);
  return (
    <div className="absolute" style={place(box)}>
      <Fader className="one-fader cm-fader cm-fader-bipolar" way={box.w} cap={12} own value={pitch} min={-1} step={0.005} why={why} onChange={value => pitchDeck(deck, value)}
        onDoubleClick={() => pitchDeck(deck, 0)} aria-label={`Pitch Deck ${deck}`} aria-valuetext={formatPitchPercent(faderRate(getMixer().fx[deck]))} />
    </div>
  );
}
