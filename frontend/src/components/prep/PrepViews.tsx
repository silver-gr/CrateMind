// The views of «Γρήγορη προετοιμασία» (pages/Prep.tsx): the walk's list and one track's card. Props only: the page
// reads the data and owns the writes, so these render under bun test.
import { useEffect, useMemo, useRef, type MouseEvent } from "react";
import { StructureMap } from "../StructureMap";
import { Button } from "../ui/button";
import { CountText } from "../ui/CountText";
import { Keys } from "../ui/KeyboardHint";
import { LoadingLine } from "../ui/LoadingLine";
import { SmartChip } from "../ui/SmartChip";
import { StatusMark } from "../ui/StatusMark";
import { barIndexAt, beatPosition, timeAtBeat, type BeatGrid } from "../../lib/beatGrid";
import { cn } from "../../lib/cn";
import { batchProgressText, cuesInTracks } from "../../lib/cueBatch";
import { Check, CircleDashed, Pause, Play, SkipForward } from "../../lib/icons";
import { trackLine } from "../../lib/menus/trackMenu";
import type { DeckId } from "../../lib/player";
import { firstBassTime, PREP_KEYS, PREP_MAX, type BarState, type PrepAction, type PrepNeeds, type PrepSession } from "../../lib/prepQueue";
import { formatClock, type CueSuggestion, type TrackStructure } from "../../lib/trackStructure";
import type { Track, TrackCue } from "../../lib/types";

/**
 * Return mouse focus to the dialog so Enter moves on instead of activating the clicked button again.
 * A button reached with Tab still takes Enter as its own.
 */
export function keepFocus(e: MouseEvent) {
  e.preventDefault();
  e.currentTarget.closest<HTMLElement>("[data-prep-dialog]")?.focus({ preventScroll: true });
}

export function PrepList({ tracks, session, cut, onPick }: { tracks: Track[]; session: PrepSession; cut: boolean; onPick(index: number): void }) {
  const byId = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);
  const currentRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => { currentRef.current?.scrollIntoView({ block: "nearest" }); }, [session.at]);
  return (
    <nav aria-label="Λίστα προετοιμασίας" className="relative min-h-[30%] shrink-0 @3xl/prep:w-[clamp(260px,32%,420px)] @3xl/prep:min-h-0">
      <div className="scroll-fade-y absolute inset-0 overflow-y-auto overscroll-contain px-3 py-3 pb-24">
        {cut && <p role="note" className="px-2 pb-2 text-2xs leading-4 text-cm-muted">{`Μόνο τα πρώτα ${PREP_MAX.toLocaleString("el-GR")} κομμάτια.`}</p>}
        <ol className="space-y-0.5">
          {session.ids.map((id, i) => {
            const track = byId.get(id);
            if (!track) return null;
            const mark = session.marks[id];
            const here = i === session.at;
            return (
              <li key={id} ref={here ? currentRef : undefined}>
                <button type="button" onMouseDown={keepFocus} onClick={() => onPick(i)} aria-current={here ? "true" : undefined}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan",
                    here ? "row-current" : "hover:bg-cm-contrast/5")}>
                  <span className="w-8 shrink-0 text-right font-mono text-2xs text-cm-faint tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-ui", mark ? "text-cm-muted" : "text-cm-text")}>{track.title || track.file_name}</span>
                    <span className="block truncate text-2xs text-cm-faint">{track.artist}</span>
                  </span>
                  {mark === "done" && <Check aria-label="έτοιμο" className="size-4 shrink-0 text-cm-cyan" />}
                  {mark === "checked" && <CircleDashed aria-label="ελέγχθηκε, δεν είναι έτοιμο" className="size-4 shrink-0 text-cm-amber" />}
                  {mark === "skipped" && <SkipForward aria-label="παραλείφθηκε" className="size-4 shrink-0 text-cm-faint" />}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
}


export const BAR_TEXT: Record<BarState, string> = {
  loading: "",
  failed: "Το downbeat αυτού του κομματιού δεν διαβάστηκε: η αρχή του bar είναι άγνωστη. Γίνεται νέα προσπάθεια όταν ξανανοίξεις το κομμάτι.",
  none: "Δεν υπάρχει beatgrid του CrateMind ή του djay για αυτό το κομμάτι: η αρχή του bar δεν ορίζεται εδώ.",
  guess: "Η αρχή του bar είναι εκτίμηση: το CrateMind δεν είναι σίγουρο ποιο beat είναι το 1.",
  unscored: "Το grid μετρήθηκε πριν το CrateMind αρχίσει να ελέγχει ποιο beat είναι το 1: τίποτα δεν λέει αν η αρχή του bar είναι σωστή.",
  sure: "Η αρχή του bar είναι σίγουρη.",
  yours: "Την αρχή του bar την όρισες εσύ.",
};

export interface PrepTrackViewProps {
  track: Track;
  /** «3 / 40». */
  position: string;
  needs: PrepNeeds;
  grid: BeatGrid | null | undefined;
  structure: TrackStructure | null | undefined;
  duration: number;
  bpm: number | null;
  cues: readonly TrackCue[];
  cueError: string | null;
  downbeatValue: number | null;
  /** «Το 1 στο μπάσο» is offered (the first bass is not on the 1). */
  bassTarget: number | null;
  bassBeat: number | null;
  refS: number | null;
  keeping: boolean;
  /** null when the displayed track is absent from the deck. */
  deckPlaying: Readonly<Record<DeckId, boolean | null>>;
  onToggleDeck(deck: DeckId): void;
  run(action: PrepAction | "reset"): void;
  onNext(): void;
  onSkip(): void;
}

/** One track of the walk: what it needs, its structure with the cues, the bar line and the cues of pads 5–8. */
export function PrepTrackView({ track, position, needs, grid, structure, duration, bpm, cues, cueError, downbeatValue, bassTarget, bassBeat, refS, keeping, deckPlaying, onToggleDeck, run, onNext, onSkip }: PrepTrackViewProps) {
  const canMoveBar = !!grid && needs.bar !== "none" && needs.bar !== "loading";
  return (
    <article aria-label={trackLine(track)} className="mx-auto max-w-3xl space-y-6">
      <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-48 flex-1">
          <p className="micro-caption text-cm-faint">{`Track ${position}`}</p>
          <h2 className="truncate text-lg font-semibold text-cm-text" title={track.title || track.file_name}>{track.title || track.file_name}</h2>
          <p className="truncate text-sm text-cm-muted">{[track.artist, bpm != null ? `${bpm.toFixed(bpm % 1 ? 1 : 0)} BPM` : null, duration > 0 ? formatClock(duration) : null].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["A", "B"] as const).map(deck => {
            const load = deck === "A" ? "deckA" : "deckB";
            const playing = deckPlaying[deck];
            const action = playing ? "Παύση" : "Αναπαραγωγή";
            return (
              <div key={deck} className="flex items-center gap-1">
                <Button type="button" onMouseDown={keepFocus} size="sm" variant="outline" onClick={() => run(load)}
                  aria-label={`Φόρτωση στο Deck ${deck}, σε παύση`}>→ Deck {deck} <Keys combo={PREP_KEYS[load]} /></Button>
                {playing !== null && (
                  <Button type="button" onMouseDown={keepFocus} size="sm" variant="soft" onClick={() => onToggleDeck(deck)}
                    aria-label={`${action} στο Deck ${deck}`}>
                    {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{action}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </header>
      <p className="text-xs text-cm-muted">Φόρτωσε το κομμάτι σε ένα deck και πάτα «Αναπαραγωγή» δίπλα του.</p>

      <div data-prep-todo className="flex flex-wrap items-center gap-2" aria-live="polite">
        {needs.loading ? <span className="text-xs text-cm-muted">Διαβάζονται τα στοιχεία του κομματιού…</span>
          : needs.ready ? <SmartChip tone="cyan" icon={Check}>Δεν λείπει τίποτα</SmartChip>
          : <>
            {needs.unknown && <SmartChip tone="muted">Άγνωστο</SmartChip>}
            {needs.todo.includes("downbeat") && <SmartChip tone="amber">{needs.bar === "unscored" ? "Αρχή του bar χωρίς έλεγχο" : "Χρειάζεται downbeat"}</SmartChip>}
            {needs.todo.includes("cues") && <SmartChip tone="amber">{needs.keep.length === 1 ? "1 προτεινόμενο cue" : `${needs.keep.length} προτεινόμενα cues`}</SmartChip>}
          </>}
        {!needs.loading && needs.structure !== "sure" && (
          <span className="text-xs text-cm-muted">{needs.structure === "none" ? "Χωρίς μετρημένη δομή: δεν προτείνονται cues." : "Αβέβαιη δομή: δεν προτείνονται cues."}</span>
        )}
      </div>

      {structure && duration > 0 && (
        <div>
          <div className="relative">
            <StructureMap sections={structure.sections} duration={duration} phrases={structure.phrases} anchors={structure.anchors} tips className="h-20" />
            {cues.map(cue => (
              <span key={cue.id} aria-hidden className="pointer-events-none absolute -top-1 h-[calc(100%+8px)] w-0.5 rounded-full bg-cm-amber"
                style={{ left: `${Math.min(100, (cue.position_ms / 1000 / duration) * 100)}%` }} />
            ))}
            {needs.suggested.map(s => (
              <span key={s.slot} aria-hidden className={cn("pointer-events-none absolute -top-1 h-[calc(100%+8px)] border-l border-dashed",
                needs.keep.includes(s) ? "border-cm-cyan" : "border-cm-faint")}
                style={{ left: `${Math.min(100, (s.time_s / duration) * 100)}%` }}>
                <span className="absolute -top-4 -left-1 font-mono text-2xs text-cm-cyan">{s.slot + 1}</span>
              </span>
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono text-2xs text-cm-faint tabular-nums"><span>0:00</span><span>{formatClock(duration)}</span></div>
          <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-cm-muted">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 w-0.5 rounded-full bg-cm-amber" />αποθηκευμένο cue</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 border-l border-dashed border-cm-cyan" />προτεινόμενο cue (pad)</span>
          </p>
        </div>
      )}

      <section aria-labelledby="prep-bar" className="space-y-3">
        <h3 id="prep-bar" className="micro-label text-cm-faint">Αρχή του bar</h3>
        {needs.bar === "loading" ? <LoadingLine label="Φόρτωση beatgrid…" className="py-2" /> : (
          <>
            <p className={cn("text-sm", needs.bar === "guess" || needs.bar === "unscored" ? "text-cm-amber" : "text-cm-muted")}>{BAR_TEXT[needs.bar]}</p>
            {grid && canMoveBar && refS != null && <BarRuler grid={grid} refS={refS} uncertain={needs.bar === "guess" || needs.bar === "unscored"}
              bassS={structure && needs.structure === "sure" ? firstBassTime(structure) : null} duration={duration} />}
            {bassBeat != null && (
              <p className="text-xs text-cm-muted">{bassBeat === 1
                ? "Το πρώτο μπάσο πέφτει στο 1 του bar, όπως συνήθως σε ένα drop."
                : `Το πρώτο μπάσο πέφτει στο beat ${bassBeat} του bar. Ένα drop πέφτει σχεδόν πάντα στο 1: άκουσέ το, και αν χρειάζεται βάλε το 1 στο μπάσο.`}</p>
            )}
            {canMoveBar && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" onMouseDown={keepFocus} size="sm" variant={needs.todo.includes("downbeat") ? "soft" : "outline"} onClick={() => run("accept")}>Σωστό <Keys combo={PREP_KEYS.accept} /></Button>
                <Button type="button" onMouseDown={keepFocus} size="sm" variant="outline" onClick={() => run("earlier")} aria-label="Η αρχή του bar ένα beat νωρίτερα">−1 beat <Keys combo={PREP_KEYS.earlier} /></Button>
                <Button type="button" onMouseDown={keepFocus} size="sm" variant="outline" onClick={() => run("later")} aria-label="Η αρχή του bar ένα beat αργότερα">+1 beat <Keys combo={PREP_KEYS.later} /></Button>
                {bassTarget != null && <Button type="button" onMouseDown={keepFocus} size="sm" variant="outline" onClick={() => run("bass")}>Το 1 στο μπάσο <Keys combo={PREP_KEYS.bass} /></Button>}
                {downbeatValue != null && <Button type="button" onMouseDown={keepFocus} size="sm" variant="ghost" onClick={() => run("reset")}>Επαναφορά στο grid</Button>}
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="prep-cues" className="space-y-3">
        <h3 id="prep-cues" className="micro-label text-cm-faint">Cues στα pads 5–8</h3>
        {cueError ? <p role="alert" className="text-sm text-cm-rose">Τα cues δεν φορτώθηκαν: {cueError}</p>
          : needs.suggested.length === 0 ? <p className="text-sm text-cm-muted">{needs.loading ? "" : "Η δομή αυτού του κομματιού δεν δίνει προτεινόμενα cues."}</p>
          : (
            <>
              <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                {needs.suggested.map(s => <SuggestionRow key={s.slot} s={s} keep={needs.keep.includes(s)} />)}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" onMouseDown={keepFocus} size="sm" variant={needs.keep.length && !needs.cuesWait ? "soft" : "outline"} disabled={!needs.keep.length || needs.cuesWait || keeping} onClick={() => run("keep")}>
                  {keeping ? "Αποθήκευση…" : "Κράτα τα cues"} <Keys combo={PREP_KEYS.keep} />
                </Button>
                <span className={cn("text-xs", needs.cuesWait ? "text-cm-amber" : "text-cm-muted")}>{needs.cuesWait
                  ? "Πρώτα η αρχή του bar: τα cues πέφτουν στα bars, οπότε πάτα «Σωστό» ή διόρθωσέ τη, και μετά κράτα τα."
                  : "Αποθηκεύονται μόνο σε άδεια pads, ποτέ πάνω σε υπάρχον cue."}</span>
              </div>
            </>
          )}
      </section>

      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-cm-border pt-4">
        <Button type="button" onMouseDown={keepFocus} size="sm" variant="ghost" onClick={onSkip}>Παράλειψη <Keys combo={PREP_KEYS.skip} /></Button>
        <Button type="button" onMouseDown={keepFocus} size="sm" variant="soft" onClick={onNext}>Επόμενο <Keys combo={PREP_KEYS.next} /></Button>
      </footer>
    </article>
  );
}

function SuggestionRow({ s, keep }: { s: CueSuggestion; keep: boolean }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <span className="w-12 shrink-0 font-mono text-xs text-cm-muted">{`pad ${s.slot + 1}`}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-cm-text">{s.label}</span>
      <span className="font-mono text-sm text-cm-text tabular-nums">{formatClock(s.time_s)}</span>
      <span className={cn("w-28 shrink-0 text-right text-xs", keep ? "text-cm-cyan" : "text-cm-faint")}>{keep ? "θα κρατηθεί" : "υπάρχει ήδη cue"}</span>
    </li>
  );
}

/** Four bars of beats around the first bass, on the grid as it stands: bar numbers on the downbeats, the bass entrance marked. */
function BarRuler({ grid, refS, bassS, duration, uncertain }: { grid: BeatGrid; refS: number; bassS: number | null; duration: number; uncertain: boolean }) {
  let first = 4 * Math.floor(beatPosition(grid, refS) / 4 + 1e-6) - 8;
  while (timeAtBeat(grid, first) < -1e-3) first += 4;   // near the start: the four bars from the first one
  const beats = Array.from({ length: 17 }, (_, i) => first + i);
  const t0 = timeAtBeat(grid, first), t1 = timeAtBeat(grid, first + 16);
  const x = (t: number) => `${((t - t0) / (t1 - t0)) * 100}%`;
  const inside = (t: number) => t >= t0 && t <= t1 && (duration <= 0 || t <= duration);
  const bassShown = bassS != null && inside(bassS);
  return (
    <div data-bar-ruler role="img" aria-label={`Τέσσερα bars γύρω από ${bassShown ? "το πρώτο μπάσο" : "την αρχή του bar"}${uncertain ? ", η αρχή του bar είναι εκτίμηση" : ""}`}
      className="relative h-14 rounded-lg border border-cm-border bg-cm-contrast/5">
      {beats.map(n => {
        const t = timeAtBeat(grid, n);
        if (t < 0 || !inside(t)) return null;
        const down = ((n % 4) + 4) % 4 === 0;
        const bar = barIndexAt(grid, t + 1e-3);
        return (
          <span key={n} aria-hidden className={cn("absolute bottom-0 w-px", down ? "h-9 bg-cm-text/70" : "h-4 bg-cm-text/25")} style={{ left: x(t) }}>
            {down && bar > 0 && n < first + 16 && <span className="absolute -top-4 left-1 font-mono text-2xs text-cm-muted tabular-nums">{`${bar}${uncertain ? "?" : ""}`}</span>}
          </span>
        );
      })}
      {bassShown && (
        <span aria-hidden className="absolute inset-y-0 w-0.5 bg-cm-cyan" style={{ left: x(bassS) }}>
          <span className="absolute bottom-0.5 left-1.5 text-2xs text-cm-cyan">μπάσο</span>
        </span>
      )}
    </div>
  );
}

/**
 * «Κράτα τα cues όλης της λίστας…»: the batch's progress with «Διακοπή» (the count and the write), or the last batch of
 * the app's run with «Αναίρεση». Nothing while neither exists.
 */
export function PrepBatchBar({ progress, last, onStop, onUndo }: {
  progress: { phase: "count" | "write" | "undo"; done: number; total: number } | null;
  last: { title: string; cues: number; tracks: number } | null;
  onStop(): void; onUndo(): void;
}) {
  if (!progress && !last) return null;
  return (
    <div data-prep-batch role="status" aria-live="polite" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-cm-border px-6 py-2 text-ui">
      {progress ? (
        <>
          <StatusMark size={14} status="running" progress={progress.total > 0 ? progress.done / progress.total : null} srText="" />
          <span className="text-cm-text">{batchProgressText(progress.phase, progress.done, progress.total)}</span>
          {progress.phase !== "undo" && <Button type="button" onMouseDown={keepFocus} size="xs" variant="outline" onClick={onStop}>Διακοπή</Button>}
        </>
      ) : last && (
        <>
          <span className="text-cm-text">Τελευταίο μαζικό κράτημα</span>
          <span className="min-w-0 truncate text-cm-muted">{last.title}</span>
          <CountText text={cuesInTracks(last.cues, last.tracks)} />
          <Button type="button" onMouseDown={keepFocus} size="xs" variant="outline" onClick={onUndo}>Αναίρεση</Button>
        </>
      )}
    </div>
  );
}
