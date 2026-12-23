/**
 * The line between the two decks: whether phrases, tempo and keys agree, how a previewed track would follow, and while the app
 * mixes how long it takes until the change, with «Τώρα» and «Διακοπή». A live mix goes before all else, its last track included.
 */
import { memo, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { statusText } from "../../components/MixStatusStrip";
import { shownKey } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import { keyRelation, soundingKey, tempoGapText, useDeckKeys, useDeckTempos } from "../../lib/deckFacts";
import { useLiveSample } from "../../lib/mix/liveBrackets";
import { getMixSession, inTransitionWindow, mixClock, mixOutPlaying, otherDeck, skipToTransition, stopMixSession, useMixSession, useMixStatus } from "../../lib/mix/mixSession";
import { MIX_VIEW_COPY, mixNowState, mixViewModel, showsMixViewSession, useMixStripShown } from "../../lib/mix/mixView";
import { useSyncLock } from "../../lib/mixer";
import { buildMeter, keptStructureIo, meterKey, METER_READ_MS } from "../../lib/phraseMeter";
import type { DeckId, DeckSlots } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import { MIX_COPY } from "../../lib/transitions/copy";
import type { Track } from "../../lib/types";
import { WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import type { Box } from "../layout";
import { useOneLayout } from "../useLayout";
import { place, seamCells } from "./cells";
import { keyEntries, phraseEntries } from "./deckWords";
import type { Ghost } from "./useGhost";

/** How the previewed row would follow the loaded one, in points; null until it is known. */
export type PairFit = { match: number | null; reasons: string[] } | null;

export const OneSeam = memo(function OneSeam({ slots, ghost, fit }: { slots: DeckSlots; ghost: Ghost | null; fit: PairFit }) {
  const cells = seamCells(useOneLayout());
  const mixing = useMixStatus() !== "idle", A = slots.A.track, B = slots.B.track, one = A ?? B;
  return (
    <div role="group" aria-label="Ανάμεσα στα decks" data-one-cell="seam" className="one-seam absolute z-10 bg-cm-panel-2 text-xs whitespace-nowrap" style={{ ...place(cells), lineHeight: `${cells.h}px` }}>
      {mixing ? <Mixing cells={cells} /> : A && B ? <Together cells={cells.calm} tracks={{ A, B }} />
        : one && ghost ? <Preview cells={cells.calm} deck={A ? "A" : "B"} track={one} ghost={ghost} fit={fit} /> : null}
    </div>
  );
});

type Calm = ReturnType<typeof seamCells>["calm"];
const GOOD = "text-cm-chartreuse", QUIET = "text-cm-muted";

const Say = ({ box, className, children }: { box: Box; className?: string; children: ReactNode }) =>
  <div data-one-number className={cn("absolute overflow-hidden", className)} style={place(box)}>{children}</div>;
const Press = ({ box, className, ...rest }: { box: Box } & ComponentProps<"button">) =>
  <button type="button" data-one-number {...rest} style={place(box)} className={cn("absolute cursor-pointer overflow-hidden text-left outline-none",
    "enabled:hover:text-cm-text focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset disabled:cursor-default disabled:opacity-55", className)} />;

function Gap({ box, a, b }: { box: Box; a: number | null; b: number | null }) {
  const near = a !== null && b !== null && Math.abs(a - b) < 0.05;
  return <Say box={box} className={cn("font-mono", near ? GOOD : QUIET)}>{tempoGapText(a, b)}</Say>;
}
const keysOf = (a: string | null, b: string | null) => {
  const keys = keyRelation(a, b);
  return { text: keys && (keys.fit ? "ταιριάζουν" : "όχι μαζί"), ink: keys?.fit ? GOOD : "text-cm-amber", codes: keys ? `${keys.a} · ${keys.b}` : "" };
};

function Together({ cells, tracks }: { cells: Calm; tracks: Record<DeckId, Track> }) {
  const io = useMemo(() => keptStructureIo(), []);
  const [meter, setMeter] = useState(() => buildMeter(io));
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      io.prune();
      const next = buildMeter(io);
      setMeter(now => meterKey(now) === meterKey(next) ? now : next);
    }, METER_READ_MS);
    return () => clearInterval(timer);
  }, [io]);
  const follower = useSyncLock() ?? "B", press = meter[follower]?.press;
  const bars = press?.ok ? press.bars : 0;
  const phrases = meter.centre === "yes" ? "Φράσεις μαζί ✓" : !press?.ok ? "" : bars === 0 ? "Φράσεις <1 bar" : `Φράσεις ${bars > 0 ? "+" : "−"}${Math.abs(bars)} ${Math.abs(bars) === 1 ? "bar" : "bars"}`;
  const tempos = useDeckTempos(), decks = useDeckKeys();
  const keys = keysOf(soundingKey(decks.A.key, decks.A.shift), soundingKey(decks.B.key, decks.B.shift));
  return <>
    <WordMenu entries={() => phraseEntries(follower, tracks[follower])} back={activePane}>
      <Press box={cells.phrase} aria-label={`Φράσεις: ${phrases || press?.title || ""}`} title={press?.title} className={meter.centre === "yes" ? GOOD : QUIET}>{phrases}</Press>
    </WordMenu>
    <Gap box={cells.gap} a={tempos.A} b={tempos.B} />
    <WordMenu entries={() => keyEntries("A", tracks.A)} back={activePane}>
      <Press box={cells.key} aria-label={`Keys: ${keys.text ?? "—"}`} title={keys.codes} className={keys.ink}>{keys.text}</Press>
    </WordMenu>
  </>;
}

function Preview({ cells, deck, track, ghost, fit }: { cells: Calm; deck: DeckId; track: Track; ghost: Ghost; fit: PairFit }) {
  // A deck that plays as in today's design publishes neither; the track then has them.
  const tempo = useDeckTempos()[deck] ?? effectiveBpm(track), own = useDeckKeys()[deck];
  const keys = keysOf(own.key ? soundingKey(own.key, own.shift) : shownKey(track), shownKey(ghost.track)), points = fit?.match ?? null;
  return <>
    <Say box={cells.phrase} className={points === null ? "text-cm-faint" : points > 84 ? GOOD : QUIET}>{points ?? "—"} στα 100</Say>
    <Gap box={cells.gap} a={tempo} b={effectiveBpm(ghost.track)} />
    <Say box={cells.key} className={keys.ink}>{keys.text}</Say>
  </>;
}

/** These stand alone: nothing is counted down yet. */
const ALONE: readonly string[] = [MIX_VIEW_COPY.loading, MIX_VIEW_COPY.loadingNext, MIX_VIEW_COPY.seeking];

function Mixing({ cells }: { cells: ReturnType<typeof seamCells> }) {
  const { LC } = useOneLayout(), s = useMixSession(), counting = useMixStripShown();
  const sample = useLiveSample(showsMixViewSession(s));
  const model = mixViewModel({ s, ...sample, structures: { playing: undefined, next: undefined } });
  const pair = `${s.currentDeck} → ${otherDeck(s.currentDeck)}`;
  let text = s.mode === "preview" ? "Προεπισκόπηση" : statusText(s, mixClock()), more = "", done = 0, now: { canMixNow: boolean; mixNowTip: string } = { canMixNow: false, mixNowTip: MIX_VIEW_COPY.noNext };
  if (counting && model.state !== "empty") {
    const { detail } = model.caption, [when, together] = detail.split(" · "), cut = s.window?.kind === "cut" || s.forceCut;
    text = ALONE.includes(detail) ? detail : model.state === "mixing" ? `${pair} ${MIX_VIEW_COPY.now}` : `${cut ? "Cut " : ""}${pair} ${when}`;
    // In a narrow column the shared bars go to the tip.
    if (together && model.state !== "mixing") more = ` · ${together}`;
    done = Math.round((model.progress ?? 0) * LC);
    now = model;
  }
  const mixNow = () => {
    // A hand-over or a new plan can arrive between the drawing of the word and the press.
    const at = getMixSession();
    if (at.id === s.id && at.currentDeck === s.currentDeck && at.queue[at.index]?.trackId === s.queue[s.index]?.trackId
      && at.queue[at.index + 1]?.trackId === s.queue[s.index + 1]?.trackId && mixNowState(at, mixClock(), mixOutPlaying()).canMixNow) skipToTransition();
  };
  const stop = s.mode === "preview" ? "Διακοπή προεπισκόπησης" : inTransitionWindow(s, mixClock()) ? MIX_COPY.stopHintWindow : MIX_COPY.stopHint;
  const { mix } = cells;
  return <>
    <div data-one-number title={text + more} className="absolute overflow-hidden font-semibold text-cm-cyan" style={place(mix.text)}>{LC < 384 ? text : text + more}</div>
    {s.mode !== "preview" && <Press box={mix.now} disabled={!now.canMixNow} title={now.mixNowTip} aria-label={MIX_VIEW_COPY.mixNow} className="px-1 text-cm-text" onClick={mixNow}>Τώρα</Press>}
    <Press box={mix.stop} disabled={s.status === "stopping"} title={stop} className="px-1 text-cm-muted" onClick={() => stopMixSession("user")}>Διακοπή</Press>
    {done > 0 && <span aria-hidden data-one-progress className="absolute bottom-0 left-0 h-0.5 bg-cm-cyan" style={{ width: done }} />}
  </>;
}
