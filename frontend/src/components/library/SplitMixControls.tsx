import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ArrowBackUp, SkipForward, SlidersHorizontal } from "../../lib/icons";
import { hostMixInSplit } from "../../lib/mix/mixHost";
import { canSkip, mixClock, mixOutPlaying, skipToTransition, useMixSession } from "../../lib/mix/mixSession";
import type { SetEditor } from "../../lib/useSetEditor";
import { MIX_COPY } from "../../lib/transitions/copy";
import { MixStatusLine } from "../MixStatusStrip";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Tip } from "../ui/tooltip";
import { FAB, FAB_PLAIN } from "./LibraryActionFabs";

/**
 * The running set mix inside the set split (the owner, 2026-12-12: "the mix bar becomes part of the set split"): the
 * line «μετάβαση σε 2:27 · ⚡ Αυτόματο · Ανάμειξη» on the split's see-through glass beside the floating buttons, and
 * over the split's own play/stop button «Μετάβαση στο επόμενο track από την επόμενη μπάρα» and «Επεξεργασία
 * μετάβασης» (the pair that plays now). When another set is open meanwhile, «Πίσω στο set που παίζει» stands at the
 * top right. While it shows, the shell leaves out its strip above the decks (`hostMixInSplit`).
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
  const setMix = s.mode === "set" && s.setId !== null && s.status !== "idle";
  const hosting = shown && setMix;
  useEffect(() => (hosting ? hostMixInSplit() : undefined), [hosting]);
  const [now, setNow] = useState(mixClock);
  useEffect(() => {
    if (!hosting) return;
    const id = window.setInterval(() => setNow(mixClock()), 500);
    return () => window.clearInterval(id);
  }, [hosting]);

  const own = hosting && s.setId === activeSetId;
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
        {mixButton}
      </div>
    </>
  );
}
