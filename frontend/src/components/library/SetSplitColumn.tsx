// «Ενεργό set δίπλα στα Αρχεία»: the active set beside the Library's table (pages/Library.tsx), as «Χτίσιμο set» draws
// its rows (components/SetColumn.tsx, lib/useSetEditor.ts), about 980 px wide and resizable. A track dropped on it from
// the table or «Ιστορικό» is appended. Plan: .omc/plans/2026-12-10-library-set-split.md §2.8.
import { memo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import SetColumn from "../SetColumn";
import SetSelect from "../SetSelect";
import AddToOtherSetMenu from "../AddToOtherSetMenu";
import { setsPlaceholder, type SetsState } from "../LibraryTools";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { ResizeHandle } from "../ui/ResizeHandle";
import { Tip } from "../ui/tooltip";
import { useSetEditor } from "../../lib/useSetEditor";
import { useBrowseList } from "../../lib/browseTarget";
import { useTrackDrop } from "../../lib/trackDrag";
import { useResizable } from "../../lib/useResizable";
import { usePlayer } from "../../lib/player";
import { setPref, usePref } from "../../lib/prefs";
import { planFor } from "../../lib/setClock";
import { useSetClockDrift } from "../../lib/useSetClockDrift";
import { SPLIT_KEY } from "../../lib/pagePanels";
import { cn } from "../../lib/cn";
import { ListMusic } from "../../lib/icons";
import type { MenuSource } from "../../lib/menus/entries";
import type { TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import { SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, SPLIT_EMPTY_HINT, SPLIT_WIDTH_KEY, splitSummary, splitWidth } from "../../lib/librarySplit";
import type { DJSet, SetTrackRow, Track } from "../../lib/types";

const NO_ROWS: SetTrackRow[] = [];

function SetSplitColumn({
  room, sets, setsState, activeSetId, onActiveSetChange, onCreateSet, onRetrySets, onSetsChanged, trackMenu, selectedTrackId,
  onOpenTrack, addToSet, onDropTrack,
}: {
  /** The most the column may take; null while the split has no room, and the column is then hidden (still mounted). */
  room: number | null;
  sets: DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  onActiveSetChange: (id: number) => void;
  onCreateSet: () => void;
  onRetrySets: () => void;
  onSetsChanged: (deleted?: number[]) => void;
  trackMenu: MenuSource<TrackMenuSubject>;
  selectedTrackId: number | null | undefined;
  onOpenTrack: (id: number) => void;
  addToSet: (setId: number, trackId: number) => Promise<boolean>;
  onDropTrack: (track: Track) => Promise<void> | void;
}) {
  const editor = useSetEditor(activeSetId, { followOutsideWrites: true });
  const { play, playingTrackId } = usePlayer();
  const navigate = useNavigate();
  const [setClocks] = usePref("setClocks");
  const loaded = activeSetId !== null && editor.loadedSetId === activeSetId;
  const clockPlan = planFor(setClocks, loaded ? activeSetId : null);
  const clockDrift = useSetClockDrift(loaded ? editor.rows : NO_ROWS, clockPlan);
  // Controller browse: the set's rows, a list of its own beside the table's; a hidden column offers none. No Load hold.
  const setBrowse = useBrowseList("library-set", {
    rows: () => (room !== null && loaded ? editor.rows.map(r => r.track) : []),
    onCursor: t => onOpenTrack(t.id),
  }, selectedTrackId);
  const { size, isDragging, handleProps } = useResizable({
    direction: "horizontal",
    initial: SET_SPLIT_DEFAULT,
    min: SET_SPLIT_MIN,
    max: SET_SPLIT_MAX,
    limit: room ?? undefined,
    storageKey: SPLIT_WIDTH_KEY,
    reverse: true,
    onClick: () => setPref("librarySplit", false),
  });
  const width = room === null ? undefined : splitWidth(size, room);
  // A set row dragged within the column is no drop here (it would add itself again); a deck still takes it.
  const { over, handlers } = useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" });

  let body: ReactNode;
  if (activeSetId === null) {
    body = setsState === "loading" ? (
      <div className="p-4"><LoadingLine label="Φόρτωση sets…" /></div>
    ) : setsState === "failed" ? (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-cm-muted">
        <p>Τα sets δεν φορτώθηκαν.</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetrySets}>Δοκίμασε ξανά</Button>
      </div>
    ) : (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets" className="w-full max-w-md"
          action={<Button type="button" size="sm" onClick={onCreateSet}>Νέο set</Button>}>
          Φτιάξε το πρώτο με «Νέο set».
        </EmptyState>
      </div>
    );
  } else if (loaded) {
    body = (
      <SetColumn editor={editor} trackMenu={trackMenu} browseBind={setBrowse.bind} playingTrackId={playingTrackId}
        clockPlan={clockPlan} clockDrift={clockDrift} selectedTrackId={selectedTrackId} onSelect={onOpenTrack} onPlay={play}
        fit="container" emptyHint={SPLIT_EMPTY_HINT}
        rowAction={track => (
          <AddToOtherSetMenu track={track} sets={sets} currentSetId={activeSetId} disabled={editor.savingOrder}
            addToSet={addToSet} onSetCreated={onSetsChanged} onOpenSet={id => navigate(`/sets?id=${id}`)} />
        )} />
    );
  } else if (editor.failedSetId === activeSetId) {
    body = (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-cm-muted">
        <p>Δεν ήταν δυνατή η φόρτωση του set</p>
        <Button type="button" variant="outline" size="sm" onClick={editor.retry}>Δοκίμασε ξανά</Button>
      </div>
    );
  } else {
    body = <div className="p-4"><LoadingLine label="Φόρτωση set…" /></div>;
  }

  return (
    <section data-library-split aria-label="Ενεργό set" hidden={room === null} style={{ width }} {...handlers}
      className={cn("@container/set-rows relative flex h-full min-h-0 shrink-0 flex-col shadow-[inset_1px_0_0_var(--cm-border)]",
        over && "bg-cm-cyan/5 ring-2 ring-inset ring-cm-cyan/50")}>
      <ResizeHandle orientation="vertical" isDragging={isDragging} ariaLabel="Αλλαγή πλάτους του set"
        collapse={{ side: "left", shortcut: SPLIT_KEY }} className="absolute inset-y-0 -left-1.5 z-30" {...handleProps} />
      <div data-split-head className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <SetSelect sets={sets} value={activeSetId} onChange={onActiveSetChange} onNew={onCreateSet} ariaLabel="Ενεργό set"
          placeholder={setsPlaceholder(setsState)}
          triggerClassName="h-8 min-w-0 flex-1 text-sm font-semibold text-cm-text [&>span]:truncate data-[size=default]:h-8" />
        {loaded && (
          <span data-split-summary className="hidden shrink-0 whitespace-nowrap text-2xs tabular-nums text-cm-muted @min-[36rem]/set-rows:inline">
            {splitSummary(editor.rows)}
          </span>
        )}
        {editor.savingOrder && <span role="status" className="shrink-0 text-2xs text-cm-faint">Αποθήκευση…</span>}
        {activeSetId !== null && (
          <Tip text="Άνοιγμα στο Χτίσιμο set">
            <button type="button" aria-label="Άνοιγμα στο Χτίσιμο set" onClick={() => navigate(`/sets?id=${activeSetId}`)}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border surface-field text-cm-muted transition hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan">
              <ListMusic className="size-4" />
            </button>
          </Tip>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">{body}</div>
    </section>
  );
}

export default memo(SetSplitColumn);
