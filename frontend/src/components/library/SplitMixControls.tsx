import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ArrowBackUp, Blend, Repeat, SkipForward, SlidersHorizontal, X } from "../../lib/icons";
import { setPaneDrawerId } from "../../lib/librarySplit";
import { hostMixInSplit } from "../../lib/mix/mixHost";
import {
  canSkip, inTransitionWindow, mixClock, mixOutPlaying, setMixEndless, skipToTransition, stopMixSession, useMixSession, type MixSession,
} from "../../lib/mix/mixSession";
import { registerMixEdit, useMixViewOpener } from "../../lib/mix/mixViewOpener";
import type { Track } from "../../lib/types";
import type { SetEditor } from "../../lib/useSetEditor";
import { MIX_COPY } from "../../lib/transitions/copy";
import { MixStatusLine, stripTitle } from "../MixStatusStrip";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Tip } from "../ui/tooltip";
import { FAB, FAB_PLAIN, FAB_TONE } from "./LibraryActionFabs";

/**
 * The running mix's floating bar inside «Αρχεία» (the owner, 2026-12-12: "the mix bar becomes part of the set split", then
 * "have it use the new style always, if there is a split, prefer the right side, if no split then display it in the one
 * main container"): the line «μετάβαση σε 2:27 · ⚡ Αυτόματο · Ανάμειξη» on see-through glass, with its round buttons.
 * One host shows it at a time: the set split (`editor` and the rest given: «Επεξεργασία μετάβασης» for the pair that plays
 * now and «Πίσω στο set που παίζει» when another set is open, over the split's own play/stop), the «Αξιολόγηση» part of
 * the split, or, with no split, the Library's own container (`layout` "row", at its bottom left, since its floating
 * buttons hold the right). While one shows, the shell leaves out its strip above the decks (`hostMixInSplit`).
 *
 * Automix and the other list mixes («Αυτόματη μίξη», no saved set) take the same place (the owner, 2026-12-12: "use the
 * new mix status bar in automix mode, besides playing a set mix"): the line starts with the mix's name, and the buttons
 * add «Συνέχεια με προτάσεις» and «Διακοπή». A host without the set's own play/stop always has «Διακοπή».
 */
/** The column of round buttons at the host's bottom right; the set's play/stop is its last. */
const MIX_COLUMN = "pointer-events-none absolute right-4 bottom-3 z-30 flex flex-col items-center gap-2";

export function SplitMixControls({ shown, editor, activeSetId, onActiveSetChange, mixButton, layout = "column", style }: {
  shown: boolean;
  editor?: SetEditor;
  activeSetId?: number | null;
  onActiveSetChange?(id: number): void;
  mixButton?: ReactNode;
  /** "column": the buttons over each other at the host's bottom right; "row": the line and its buttons in one row. */
  layout?: "column" | "row";
  /** The row's place in its host (its `bottom`, which follows the host's floating buttons). */
  style?: CSSProperties;
}) {
  const s = useMixSession();
  const opener = useMixViewOpener();
  const backGlyph = useIconPlay();
  const viewGlyph = useIconPlay();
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
  const editPair = setMix && s.setId === activeSetId && editor && current && next
    ? editor.rows.findIndex((row, i) => row.track.id === current.track.id && editor.rows[i + 1]?.track.id === next.track.id)
    : -1;
  const pair = own ? editPair : -1;
  useEffect(() => {
    // The set keeps its editor while the open drawer moves the mix bar to the Library row.
    if (!editor || editor.loadedSetId !== activeSetId || editPair < 0) return;
    return registerMixEdit(() => editor.editTransition(editPair));
  }, [editor, activeSetId, editPair]);
  const skippable = hosting && canSkip(s, now, mixOutPlaying());
  // With no mix here, the set host still shows its «Αναπαραγωγή ως μίξη» button (d0323fbe hid it with the bar).
  if (!hosting) return mixButton && layout === "column" ? <div className={MIX_COLUMN}>{mixButton}</div> : null;

  const line = (
    <div data-split-mix-line className="glass cm-dense pointer-events-auto flex h-10 max-w-full min-w-0 items-center rounded-full border border-cm-border-hi px-3.5 shadow-cm-3">
      {listMix && <ListLead s={s} />}
      <MixStatusLine s={s} now={now} />
    </div>
  );
  const buttons = (
    <>
      {opener && (
        <Tip side={layout === "row" ? "top" : "left"} text="Προβολή μίξης">
          <button type="button" data-mix-view data-local-space aria-label="Προβολή μίξης"
            aria-pressed={opener.open} aria-controls={setPaneDrawerId("mix")}
            {...viewGlyph.hover} onClick={() => { viewGlyph.play(); opener.toggle(); }}
            className={cn(FAB, FAB_PLAIN, FAB_TONE.blue, "w-10", opener.open && "border-cm-blue/50 text-cm-blue")}>
            <BarIcon ref={viewGlyph.icon} icon={Blend} className="size-4" />
          </button>
        </Tip>
      )}
      {own && editor && pair >= 0 && (
        <Tip side="left" text="Επεξεργασία μετάβασης">
          <button type="button" data-mix-edit aria-label="Επεξεργασία μετάβασης"
            {...editGlyph.hover} onClick={() => { editGlyph.play(); editor.editTransition(pair); }}
            className={cn(FAB, FAB_PLAIN, FAB_TONE.violet, "w-10")}>
            <BarIcon ref={editGlyph.icon} icon={SlidersHorizontal} className="size-4" />
          </button>
        </Tip>
      )}
      {listMix && (
        <Tip side={layout === "row" ? "top" : "left"} text="Συνέχεια με προτάσεις όταν τελειώσει η λίστα">
          <button type="button" data-mix-endless aria-label="Συνέχεια με προτάσεις" aria-pressed={s.endless}
            {...endlessGlyph.hover} onClick={() => { endlessGlyph.play(); setMixEndless(!s.endless); }}
            className={cn(FAB, FAB_PLAIN, "w-10", s.endless && "border-cm-cyan/50 text-cm-cyan hover:text-cm-cyan")}>
            <BarIcon ref={endlessGlyph.icon} icon={Repeat} className="size-4" />
          </button>
        </Tip>
      )}
      <Tip side={layout === "row" ? "top" : "left"} text="Μετάβαση στο επόμενο track από την επόμενη μπάρα">
        {/* aria-disabled, not disabled: a disabled button gets no hover or focus, so its tooltip would be unreachable. */}
        <button type="button" data-mix-skip aria-label={MIX_COPY.skip} aria-disabled={!skippable}
          {...(skippable ? skipGlyph.hover : undefined)}
          onClick={skippable ? () => { skipGlyph.play(); skipToTransition(); } : undefined}
          className={cn(FAB, FAB_PLAIN, FAB_TONE.amber, "w-10 aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}>
          <BarIcon ref={skipGlyph.icon} icon={SkipForward} className="size-4" />
        </button>
      </Tip>
      {(listMix || !mixButton) && (
        <Tip side={layout === "row" ? "top" : "left"} text={inTransitionWindow(s, now) ? MIX_COPY.stopHintWindow : MIX_COPY.stopHint}>
          <button type="button" data-mix-stop aria-label={MIX_COPY.stop}
            {...stopGlyph.hover} onClick={() => { stopGlyph.play(); stopMixSession("user"); }}
            className={cn(FAB, FAB_PLAIN, "w-10 border-cm-rose/50 text-cm-rose hover:border-cm-rose/60 hover:bg-cm-rose/12 hover:text-cm-rose")}>
            <BarIcon ref={stopGlyph.icon} icon={X} className="size-4" />
          </button>
        </Tip>
      )}
    </>
  );

  if (layout === "row") {
    return (
      <div data-mix-float="row" style={style} className="pointer-events-none absolute right-60 left-3 z-30 flex items-center gap-2">
        {line}
        {buttons}
      </div>
    );
  }
  return (
    <>
      {s.setId !== activeSetId && s.setId !== null && onActiveSetChange && (
        <div className="pointer-events-none absolute top-3 right-4 z-30">
          <Tip side="left" text={`Πίσω στο set που παίζει: «${s.setTitle}»`}>
            <button type="button" data-mix-back aria-label="Πίσω στο set που παίζει"
              {...backGlyph.hover} onClick={() => { backGlyph.play(); onActiveSetChange(s.setId!); }}
              className={cn(FAB, FAB_PLAIN, "w-10 border-cm-cyan/75 text-cm-cyan hover:border-cm-cyan hover:text-cm-cyan")}>
              <BarIcon ref={backGlyph.icon} icon={ArrowBackUp} className="size-4" />
            </button>
          </Tip>
        </div>
      )}
      <div className="pointer-events-none absolute right-16 bottom-3 left-3 z-30 flex justify-end">{line}</div>
      <div className={MIX_COLUMN}>
        {buttons}
        {mixButton}
      </div>
    </>
  );
}

const titleOf = (track: Track) => track.title || track.file_name;

/**
 * A list mix's lead on the line: its name in cyan, then the dot (the owner, 2026-12-12: "remove the τώρα επόμενο …
 * keep Automix (color it) and the center dot"). On the last track it still says what plays, «τώρα …», as he asked.
 */
function ListLead({ s }: { s: MixSession }) {
  const current = s.queue[s.index];
  const last = !s.queue[s.index + 1];
  return (
    <span data-mix-list className="mr-1.5 flex min-w-0 items-center gap-1.5 text-xs">
      <span className="shrink-0 font-semibold text-cm-cyan">{stripTitle(s)}</span>
      {last && current && <>
        <span className="shrink-0 text-cm-muted">{MIX_COPY.now}</span>
        <span className="max-w-[16rem] min-w-0 truncate text-cm-text">{titleOf(current.track)}</span>
      </>}
      <span aria-hidden="true" className="shrink-0 text-cm-faint">·</span>
    </span>
  );
}
