import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ArrowBackUp, Repeat, SkipForward, SlidersHorizontal, X } from "../../lib/icons";
import { hostMixInSplit } from "../../lib/mix/mixHost";
import {
  canSkip, inTransitionWindow, mixClock, mixOutPlaying, setMixEndless, skipToTransition, stopMixSession, useMixSession, type MixSession,
} from "../../lib/mix/mixSession";
import type { Track } from "../../lib/types";
import type { SetEditor } from "../../lib/useSetEditor";
import { MIX_COPY } from "../../lib/transitions/copy";
import { MixStatusLine, stripTitle } from "../MixStatusStrip";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Tip } from "../ui/tooltip";
import { FAB, FAB_PLAIN } from "./LibraryActionFabs";

/**
 * The running set mix inside the set split (the owner, 2026-12-12: "the mix bar becomes part of the set split"): the
 * line «μετάβαση σε 2:27 · ⚡ Αυτόματο · Ανάμειξη» on the split's see-through glass beside the floating buttons, and
 * over the split's own play/stop button «Μετάβαση στο επόμενο track από την επόμενη μπάρα» and «Επεξεργασία
 * μετάβασης» (the pair that plays now). When another set is open meanwhile, «Πίσω στο set που παίζει» stands at the
 * top right. While it shows, the shell leaves out its strip above the decks (`hostMixInSplit`).
 *
 * Automix and the other list mixes («Αυτόματη μίξη», no saved set) take the same place (the owner, 2026-12-12: "use the
 * new mix status bar in automix mode, besides playing a set mix"): the line names the mix and what plays and comes
 * next, as the strip did, and the column adds «Συνέχεια με προτάσεις» and «Διακοπή» over the open set's own button.
 */
export function SplitMixControls({ shown, editor, activeSetId, onActiveSetChange, mixButton }: {
  shown: boolean;
  editor: SetEditor;
  activeSetId: number | null;
  onActiveSetChange(id: number): void;
  mixButton: ReactNode;
}) {
  const s = useMixSession();
  const backGlyph = useIconPlay();
  const editGlyph = useIconPlay();
  const skipGlyph = useIconPlay();
  const endlessGlyph = useIconPlay();
  const stopGlyph = useIconPlay();
  const setMix = s.mode === "set" && s.setId !== null && s.status !== "idle";
  const listMix = s.mode === "set" && s.setId === null && s.status !== "idle";
  const hosting = shown && (setMix || listMix);
  useEffect(() => (hosting ? hostMixInSplit() : undefined), [hosting]);
  const [now, setNow] = useState(mixClock);
  useEffect(() => {
    if (!hosting) return;
    const id = window.setInterval(() => setNow(mixClock()), 500);
    return () => window.clearInterval(id);
  }, [hosting]);

  const own = hosting && setMix && s.setId === activeSetId;
  const current = s.queue[s.index];
  const next = s.queue[s.index + 1];
  // The pair that plays now, as rows of the open set (a missing track can make the queue differ from the rows).
  const pair = own && current && next
    ? editor.rows.findIndex((row, i) => row.track.id === current.track.id && editor.rows[i + 1]?.track.id === next.track.id)
    : -1;
  const skippable = hosting && canSkip(s, now, mixOutPlaying());

  return (
    <>
      {hosting && s.setId !== activeSetId && s.setId !== null && (
        <div className="pointer-events-none absolute top-3 right-4 z-30">
          <Tip side="left" text={`Πίσω στο set που παίζει: «${s.setTitle}»`}>
            <button type="button" data-mix-back aria-label="Πίσω στο set που παίζει"
              {...backGlyph.hover} onClick={() => { backGlyph.play(); onActiveSetChange(s.setId!); }}
              className={cn(FAB, FAB_PLAIN, "w-10 border-cm-cyan/50 text-cm-cyan hover:text-cm-cyan")}>
              <BarIcon ref={backGlyph.icon} icon={ArrowBackUp} className="size-4" />
            </button>
          </Tip>
        </div>
      )}
      {hosting && (
        <div className="pointer-events-none absolute right-16 bottom-3 left-3 z-30 flex justify-end">
          <div data-split-mix-line className="glass cm-dense pointer-events-auto flex h-10 max-w-full min-w-0 items-center rounded-full border border-cm-border-hi px-3.5 shadow-cm-3">
            {listMix && <ListLead s={s} />}
            <MixStatusLine s={s} now={now} />
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute right-4 bottom-3 z-30 flex flex-col items-center gap-2">
        {own && pair >= 0 && (
          <Tip side="left" text="Επεξεργασία μετάβασης">
            <button type="button" data-mix-edit aria-label="Επεξεργασία μετάβασης"
              {...editGlyph.hover} onClick={() => { editGlyph.play(); editor.editTransition(pair); }}
              className={cn(FAB, FAB_PLAIN, "w-10")}>
              <BarIcon ref={editGlyph.icon} icon={SlidersHorizontal} className="size-4" />
            </button>
          </Tip>
        )}
        {hosting && listMix && (
          <Tip side="left" text="Συνέχεια με προτάσεις όταν τελειώσει η λίστα">
            <button type="button" data-mix-endless aria-label="Συνέχεια με προτάσεις" aria-pressed={s.endless}
              {...endlessGlyph.hover} onClick={() => { endlessGlyph.play(); setMixEndless(!s.endless); }}
              className={cn(FAB, FAB_PLAIN, "w-10", s.endless && "border-cm-cyan/50 text-cm-cyan hover:text-cm-cyan")}>
              <BarIcon ref={endlessGlyph.icon} icon={Repeat} className="size-4" />
            </button>
          </Tip>
        )}
        {hosting && (
          <Tip side="left" text="Μετάβαση στο επόμενο track από την επόμενη μπάρα">
            {/* aria-disabled, not disabled: a disabled button gets no hover or focus, so its tooltip would be unreachable. */}
            <button type="button" data-mix-skip aria-label={MIX_COPY.skip} aria-disabled={!skippable}
              {...(skippable ? skipGlyph.hover : undefined)}
              onClick={skippable ? () => { skipGlyph.play(); skipToTransition(); } : undefined}
              className={cn(FAB, FAB_PLAIN, "w-10 aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}>
              <BarIcon ref={skipGlyph.icon} icon={SkipForward} className="size-4" />
            </button>
          </Tip>
        )}
        {hosting && listMix && (
          <Tip side="left" text={inTransitionWindow(s, now) ? MIX_COPY.stopHintWindow : MIX_COPY.stopHint}>
            <button type="button" data-mix-stop aria-label={MIX_COPY.stop}
              {...stopGlyph.hover} onClick={() => { stopGlyph.play(); stopMixSession("user"); }}
              className={cn(FAB, FAB_PLAIN, "w-10 border-cm-rose/50 text-cm-rose hover:bg-cm-rose/12 hover:text-cm-rose")}>
              <BarIcon ref={stopGlyph.icon} icon={X} className="size-4" />
            </button>
          </Tip>
        )}
        {mixButton}
      </div>
    </>
  );
}

const titleOf = (track: Track) => track.title || track.file_name;

/** A list mix's lead on the line: its name, then «τώρα» and «επόμενο» with the two titles, as the strip had them. */
function ListLead({ s }: { s: MixSession }) {
  const current = s.queue[s.index];
  const next = s.queue[s.index + 1];
  return (
    <span data-mix-list className="mr-2 flex min-w-0 items-center gap-1.5 text-xs">
      <span className="shrink-0 font-semibold text-cm-text">{stripTitle(s)}</span>
      {current && <>
        <span className="shrink-0 text-cm-muted">{MIX_COPY.now}</span>
        <span className="max-w-[14rem] min-w-0 truncate text-cm-text">{titleOf(current.track)}</span>
      </>}
      {next && <>
        <span className="shrink-0 text-cm-muted">{MIX_COPY.next}</span>
        <span className="max-w-[14rem] min-w-0 truncate text-cm-text">{titleOf(next.track)}</span>
      </>}
      <span aria-hidden="true" className="shrink-0 text-cm-faint">·</span>
    </span>
  );
}
