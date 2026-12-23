/**
 * The eight pads of a deck in one row: its cues and the suggested ones, or what the other three banks do. A press is the
 * controller's; the right-click is today's, but that an empty pad has no settings.
 */
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type RefObject } from "react";
import { toast } from "sonner";
import { CUE_KIND_LABELS, cueColor, CueEditor, formatCueTime } from "../../components/PlayerCues";
import { fillColor } from "../../components/ui/BandMeter";
import { ActionContextMenu } from "../../components/ui/context-menu";
import { Popover, PopoverAnchor, PopoverContent } from "../../components/ui/popover";
import { bankPadFaces, bankPadPress, padBankMenuEntries, type PadColor } from "../../lib/bankPads";
import { cn } from "../../lib/cn";
import { assignPad } from "../../lib/cuePads";
import { useDeckFace } from "../../lib/deckFace";
import { jumpPadTargets, pressJumpPad } from "../../lib/jumpPadActions";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { cuePadMenuEntries } from "../../lib/menus/cuePadMenu";
import { deckTransportOf, transportOwnerOf } from "../../lib/mix/deckTransport";
import { PAD_BANK_LABEL, setPadBank, usePadBank, usePadShift, type PadBank } from "../../lib/padBank";
import { ownsPlaybackKeys, type DeckId } from "../../lib/player";
import { getPref } from "../../lib/prefs";
import { queuePad, usePreTrigger } from "../../lib/preTriggerStore";
import { quantizeGrid, snapToBeat } from "../../lib/quantize";
import { SECTION_COLOR } from "../../lib/sectionSpans";
import { addDeckTrackToActiveSet, ratePreviousTransition } from "../../lib/setPads";
import { useTrackCues } from "../../lib/trackCues";
import { formatClock, suggestionTitle } from "../../lib/trackStructure";
import type { Track } from "../../lib/types";
import { useWholeMenu } from "../blocks/word";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { place } from "./cells";
import { toPane } from "./controls";
import { sendDeck } from "./playback";

interface Pads { deck: DeckId; track: Track; boxes: readonly Box[] }

export function OnePads(pads: Pads) {
  const bank = usePadBank(pads.deck);
  return bank === "cue" ? <CueBank {...pads} /> : <OtherBank key={bank} {...pads} bank={bank} />;
}

/** A pad's number, and on its right the name over the time, or one of the two. `under`: the name alone, under the number, where a narrow
 *  pad has more room for it. `ink`: the number's colour, and the border's of one that is lit. */
function Pad({ box, slot, name, time, under, ink, className, ...button }: { box: Box; slot: number; name?: string; time?: string; under?: boolean; ink?: string } & Omit<ComponentProps<"button">, "slot">) {
  const h = box.h - 2, two = !!name && !!time;
  return (
    <button type="button" data-pad={slot} {...button} className={cn("one-pad absolute", className)} style={{ ...place(box), "--pad": ink } as CSSProperties}>
      <span className="one-pad-number" style={{ lineHeight: under ? "14px" : `${h}px` }}>{slot + 1}</span>
      {name && <span className={cn("one-pad-name", under && "one-pad-under")} style={{ top: under ? h - 15 : (h - (two ? 26 : 14)) / 2 }}>{name}</span>}
      {time && <span className="one-pad-time" style={{ top: (h - (two ? 26 : 12)) / 2 + (two ? 14 : 0) }}>{time}</span>}
    </button>
  );
}

// ---- Cues ----------------------------------------------------------------------------------------------------------------

const NONE: readonly null[] = Array<null>(8).fill(null);

function CueBank({ deck, track, boxes }: Pads) {
  const { W } = useOneLayout();
  // The face may still be the last track's.
  const slots = useDeckFace(deck, face => face?.trackId === track.id ? face.slots : NONE), ghosts = useDeckFace(deck, face => face?.trackId === track.id ? face.ghosts : NONE);
  const canSeek = useDeckFace(deck, face => face?.canSeek ?? false), canCapture = useDeckFace(deck, face => face?.canCapture ?? false), error = useDeckFace(deck, face => face?.error ?? null);
  const state = useTrackCues(track.id);
  const queued = usePreTrigger(deck);
  const [editing, setEditing] = useState<{ slot: number; deleting: boolean } | null>(null);
  const row = useRef<HTMLDivElement>(null), anchor = useRef<HTMLElement>(null);
  const padAt = (slot: number) => {
    const cue = state.cues.find(one => one.id === slots[slot]) ?? null;
    return { cue, ghost: cue ? null : ghosts[slot] ?? null, pending: cue ? state.pendingCueIds.has(cue.id) : state.pendingKinds.has("cue") };
  };
  /** A new cue on this pad. The player's own press would jump to the suggestion that stands there. */
  const save = async (slot: number, seconds: number, label: string | null) => {
    try { assignPad(track.id, slot, (await state.createCue({ position_ms: Math.round(seconds * 1000), kind: "cue", label })).id); }
    catch { toast.error("Το cue δεν αποθηκεύτηκε."); }
  };
  const here = (slot: number) => {
    const t = deckTransportOf(deck);
    if (!t?.ready || t.trackId !== track.id) return;
    const now = t.position(), grid = t.onEngine && getPref("quantize") ? quantizeGrid(t.grid, t.bpm) : null;
    void save(slot, (grid && snapToBeat(grid, now, t.duration)) ?? now, null);
  };
  const edit = (slot: number, deleting: boolean) => {
    anchor.current = row.current?.querySelector<HTMLElement>(`[data-pad="${slot}"]`) ?? null;
    setEditing({ slot, deleting });
  };
  const menu = useWholeMenu<number>({
    entries: slot => {
      const { cue, ghost, pending } = padAt(slot), media = deckTransportOf(deck)?.media;
      const settings = () => edit(slot, false);
      return cuePadMenuEntries({
        cue, ghost, pending, canSeek, canCapture: canCapture && state.loaded, settings, deleteCue: () => edit(slot, true),
        cues: state.cues.map(one => ({ id: one.id, label: `${CUE_KIND_LABELS[one.kind]} ${formatCueTime(one.position_ms)}${one.label ? ` · ${one.label}` : ""}` })),
        shortcut: media && ownsPlaybackKeys(media, deck === "A") && !transportOwnerOf(deck) ? String(slot + 1) : undefined,
        jump: () => sendDeck(deck, "jump", cue ? cue.position_ms / 1000 : ghost!.time_s),
        keep: () => { void save(slot, ghost!.time_s, ghost!.label); }, capture: () => here(slot), assign: id => { assignPad(track.id, slot, id); },
      }).filter(entry => cue || !("onSelect" in entry) || entry.onSelect !== settings);
    },
  });
  const edited = editing && padAt(editing.slot).cue;
  return <>
    <ActionContextMenu rowSelector="[data-pad]" pick={pad => Number(pad.dataset.pad)} menu={menu}>
      <div ref={row} role="group" aria-label="Cue pads 1–8" className="contents">
        {boxes.map((box, slot) => {
          const { cue, ghost, pending } = padAt(slot), n = slot + 1, label = cue?.label?.trim() || null;
          const name = cue ? label ?? CUE_KIND_LABELS[cue.kind] : ghost?.label, time = cue ? formatCueTime(cue.position_ms).split(".")[0] : ghost ? formatClock(ghost.time_s) : undefined;
          return (
            <Pad key={slot} box={box} slot={slot} name={W < 1700 ? undefined : name} time={box.w < 52 ? undefined : time}
              ink={ghost?.kind ? SECTION_COLOR[ghost.kind] : cue || ghost ? cueColor(n).colorValue : undefined}
              data-ghost={ghost ? "" : undefined} data-waits={queued.items.some(one => one.pad === slot) || undefined}
              disabled={pending || (cue || ghost ? !canSeek : !canCapture || !state.loaded)}
              aria-label={cue ? `Pad ${n}: ${CUE_KIND_LABELS[cue.kind]} ${formatCueTime(cue.position_ms)}${label ? ` · ${label}` : ""}` : ghost ? `Pad ${n}: ${suggestionTitle(ghost)}` : `Ανάθεση pad ${n} στο τρέχον σημείο`}
              title={error ?? (cue ? `${label ? `${label} · ${formatCueTime(cue.position_ms)}` : CUE_KIND_LABELS[cue.kind]} · πλήκτρο ${n}` : ghost ? suggestionTitle(ghost) : "Πάτησε για cue στο τρέχον σημείο")}
              onClick={event => {
                // The Mac's right-click opens the menu and presses nothing.
                if (event.ctrlKey) return;
                if (event.shiftKey && getPref("preTrigger")) queuePad(deck, slot); else sendDeck(deck, "pad", slot);
              }} />
          );
        })}
      </div>
    </ActionContextMenu>
    <Popover open={!!edited} onOpenChange={open => { if (!open) setEditing(null); }}>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLElement>} />
      <PopoverContent data-player-cues align="start" collisionPadding={8} className="one-editor w-80 p-3" style={{ animation: "none" }} onCloseAutoFocus={event => toPane(event, null)}>
        {edited && <>
          <p className="mb-2 text-sm font-semibold">Pad {editing.slot + 1}</p>
          <CueEditor key={`${edited.id}:${editing.deleting}`} cue={edited} ordinal={editing.slot + 1} state={state} confirmDelete={editing.deleting} onClose={() => setEditing(null)} />
        </>}
      </PopoverContent>
    </Popover>
  </>;
}

// ---- Ratings, jumps, statuses ----------------------------------------------------------------------------------------------

/** Where each jump would land, read four times a second: the place moves. */
function useLandings(deck: DeckId, shifted: boolean, on: boolean): string[] {
  const read = () => on ? jumpPadTargets(deck, shifted).map(at => at === null ? "—" : `→ ${formatClock(at)}`).join() : "";
  const [text, setText] = useState(read);
  useEffect(() => {
    if (!on) return;
    setText(read());
    const timer = setInterval(() => setText(read()), 250);
    return () => clearInterval(timer);
  }, [deck, shifted, on]);
  return text.split(",");
}

const inkOf = (color: PadColor): string => "tone" in color ? `var(--color-cm-${color.tone})` : fillColor(color.ramp, color.at, color.of);

function OtherBank({ deck, track, boxes, bank }: Pads & { bank: Exclude<PadBank, "cue"> }) {
  const shifted = usePadShift(), jump = bank === "jump", landings = useLandings(deck, shifted, jump), narrow = boxes[0].w < 80;
  const press = (slot: number, shift: boolean) => {
    const what = bankPadPress(bank, slot, shift);
    // Nothing is written behind an open window or menu; a jump is a seek.
    if (!what || (what.kind !== "jump" && hasOpenSurface())) return;
    if (what.kind === "jump") pressJumpPad(deck, what.pad, what.shifted);
    else if (what.kind === "pair") void ratePreviousTransition(deck, what.rating);
    else if (what.kind === "set-add") void addDeckTrackToActiveSet(deck);
    else sendDeck(deck, what.cmd, what.value);
  };
  const menu = useWholeMenu<number>({ entries: () => padBankMenuEntries(bank, next => setPadBank(deck, next)) });
  return (
    <ActionContextMenu rowSelector="[data-pad]" pick={pad => Number(pad.dataset.pad)} menu={menu}>
      <div role="group" aria-label={`Pads 1–8 · ${PAD_BANK_LABEL[bank]}`} className="contents">
        {bankPadFaces(bank, shifted, undefined, track).map((face, slot) => {
          const dark = face.off || (jump && landings[slot] === "—");
          const name = jump && !shifted && !narrow ? `${face.label} ${face.caption}` : face.stars ? `${face.stars}/5` : face.label;
          return (
            <Pad key={slot} box={boxes[slot]} slot={slot} name={name} under={narrow && !jump} time={jump ? landings[slot].slice(narrow && !dark ? 2 : 0) : narrow ? undefined : face.caption} ink={face.off ? undefined : inkOf(face.color)}
              data-current={face.current || undefined} aria-disabled={dark} title={face.title}
              aria-label={`Pad ${slot + 1}: ${face.title}${jump && !dark ? `, στο ${landings[slot].slice(2)}` : ""}${face.current ? " (η τιμή του track)" : ""}`}
              // One that does nothing stays alive: with ⇧ it has another side.
              onClick={event => { if (!event.ctrlKey) press(slot, shifted || event.shiftKey); }} />
          );
        })}
      </div>
    </ActionContextMenu>
  );
}
