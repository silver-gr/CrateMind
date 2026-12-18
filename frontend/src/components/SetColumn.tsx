// The open set's rows as «Χτίσιμο set» draws them, shared by that page and the Library's set column
// (components/library/SetSplitColumn.tsx): the timeline, its row and pair menus, and the transition editor. The state
// and the edits are `useSetEditor`'s; the page passes its own track menu, browse list and selection.
import { cn } from "../lib/cn";
import type { ReactNode, RefObject } from "react";
import { motion } from "motion/react";
import { toast } from "sonner";
import SetTimeline from "./SetTimeline";
import { ActionContextMenu } from "./ui/context-menu";
import { TransitionEditorDialog } from "./transitions/TransitionEditorDialog";
import { BROWSE_FOCUS_CLASS, type useBrowseList } from "../lib/browseTarget";
import { eitherMenu, mapMenu, SEPARATOR, type MenuSource } from "../lib/menus/entries";
import type { TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { transitionMenuEntries } from "../lib/menus/transitionMenu";
import { ChevronDown, ChevronUp, X } from "../lib/icons";
import { usePref, type SetClockPlan } from "../lib/prefs";
import { api } from "../lib/api";
import { writeRating } from "../lib/fastRating";
import { applyCarry } from "../lib/transitions/carry";
import { pairKey } from "../lib/transitions/types";
import type { useSetClockDrift } from "../lib/useSetClockDrift";
import type { SetEditor } from "../lib/useSetEditor";
import type { Track } from "../lib/types";

/** How long a closing menu takes (its fade), as in PlayHistory and the crate menu: a field it opens waits for it. */
const MENU_CLOSE_MS = 300;

export default function SetColumn({
  editor, trackMenu, browseBind, scrollRef, playingTrackId, clockPlan, clockDrift, selectedTrackId, onSelect, onPlay,
  onBridge, rowAction, fit, emptyHint, mixFrom,
}: {
  editor: SetEditor;
  trackMenu: MenuSource<TrackMenuSubject>;
  browseBind: ReturnType<typeof useBrowseList>["bind"];
  scrollRef?: RefObject<HTMLDivElement | null>;
  playingTrackId: number | null;
  clockPlan: SetClockPlan | null;
  clockDrift: ReturnType<typeof useSetClockDrift>;
  selectedTrackId: number | null | undefined;
  onSelect: (trackId: number) => void;
  onPlay: (track: Track) => void;
  onBridge?: (i: number) => void;
  rowAction?: (track: Track) => ReactNode;
  fit?: "viewport" | "container";
  emptyHint?: ReactNode;
  /** «Μίξη set από εδώ» on a row (`useSetMixButton`'s `mixFrom`): starts the set's mix at row `i`. */
  mixFrom?: { start(i: number): void; reason(i: number): string | false };
}) {
  const {
    setId, rows, setEditingNote, savingOrder, loadedSetId, pairNotes, commitOrder, reorder, remove, saveNote, editingNote,
    warningsByPair, transitions, mixable, editTransition, previewTransition, elsewhere, editorPair, closeEditor, setTransitions,
  } = editor;
  const [libraryProfile] = usePref("libraryProfile");

  const setRowMenu = mapMenu(trackMenu, (position: number): TrackMenuSubject | null => {
    const i = rows.findIndex(row => row.position === position);
    // The row was removed, or another set opened: nothing to show.
    if (i < 0) return null;
    const row = rows[i];
    return {
      kind: "track",
      // The set's rows carry the status on their profile.
      track: { ...row.track, personal_status: row.profile?.personal_status ?? row.track.personal_status },
      inOwnSet: true,
      setMixFrom: mixFrom && { onSelect: () => mixFrom.start(i), reason: mixFrom.reason(i) },
      placeItems: [
        { type: "item", icon: ChevronUp, label: "Μετακίνηση πάνω", disabled: savingOrder || i === 0, onSelect: () => void reorder(i, i - 1) },
        { type: "item", icon: ChevronDown, label: "Μετακίνηση κάτω", disabled: savingOrder || i === rows.length - 1, onSelect: () => void reorder(i, i + 1) },
        SEPARATOR,
        { type: "item", icon: X, label: "Αφαίρεση από το set", danger: true, disabled: savingOrder, onSelect: () => void remove(row.track.id, row.position) },
      ],
    };
  });
  // A connector between rows i and i+1: the pill's ▶ and edit, «γέφυρα» and the pair note.
  const connectorMenu: MenuSource<number> = {
    entries: i => {
      const from = rows[i]?.track, to = rows[i + 1]?.track;
      if (!from || !to) return [];
      return transitionMenuEntries({
        hasTransition: !!transitions[pairKey(from.id, to.id)],
        mixable: mixable[from.id] !== false && mixable[to.id] !== false,
        hasNote: !!pairNotes[`${from.id}-${to.id}`]?.notes,
        preview: () => previewTransition(i),
        edit: () => editTransition(i),
        bridge: onBridge && (() => onBridge(i)),
        // After the menu has closed and handed the focus back, or the field would open and close on that blur.
        note: () => { const position = rows[i].position; window.setTimeout(() => setEditingNote(position), MENU_CLOSE_MS); },
        clearNote: () => void saveNote(from.id, to.id, null),
      });
    },
  };
  const timelineMenu = eitherMenu(setRowMenu, connectorMenu);

  return (<>
    <ActionContextMenu menu={timelineMenu} rowSelector="[data-set-position],[data-set-connector]"
      pick={row => {
        // A connector belongs to the row card just before it.
        const card = row.hasAttribute("data-set-connector") ? row.previousElementSibling : row;
        const i = loadedSetId === setId && card instanceof HTMLElement ? rows.findIndex(r => r.position === Number(card.dataset.setPosition)) : -1;
        if (i < 0) return null;
        return card === row ? { first: rows[i].position } : i + 1 < rows.length ? { second: i } : null;
      }}>
    <div className={`flex min-h-0 flex-1 flex-col ${BROWSE_FOCUS_CLASS}`} {...browseBind}>
    <motion.div ref={scrollRef} layoutScroll className={cn("scroll-fade-y min-h-0 flex-1 overflow-auto", fit === "container" ? "pb-15" : "pb-14")} aria-busy={editor.savingOrder}>
      <SetTimeline
        key={editor.setId}
        rows={editor.loadedSetId === editor.setId ? editor.rows : []}
        disabled={savingOrder}
        playingTrackId={playingTrackId}
        clockPlan={clockPlan}
        clockDrift={clockDrift}
        selectedTrackId={selectedTrackId}
        onSelect={onSelect}
        pairNotes={pairNotes}
        onReorder={commitOrder}
        onMove={reorder}
        onRemove={remove}
        onPlay={onPlay}
        onBridge={onBridge}
        onSaveNote={(fromId, toId, notes) => void saveNote(fromId, toId, notes)}
        editingNote={editingNote}
        onEditingNote={setEditingNote}
        warnings={libraryProfile === "dj" ? warningsByPair : undefined}
        transitions={transitions}
        mixable={mixable}
        onEditTransition={editTransition}
        onPreviewTransition={previewTransition}
        elsewhere={elsewhere}
        onUseCarried={offer => { if (setId !== null) applyCarry(setId, offer, { save: api.saveSetTransition, announce: () => window.dispatchEvent(new Event("cratemind:set-transition")) })
          .then(() => toast.success("Η μετάβαση αντιγράφηκε σε αυτό το set"), () => toast.error("Δεν ήταν δυνατή η αντιγραφή της μετάβασης")); }}
        onRateEnergy={(row, action) => { void writeRating(action, { id: row.track.id, title: row.track.title || row.track.file_name }, { energy: row.profile?.energy ?? null, darkness: row.profile?.darkness ?? null, melody: row.profile?.melody ?? null }); }}
        rowAction={rowAction}
        fit={fit}
        emptyHint={emptyHint}
      />
    </motion.div>
    </div>
    </ActionContextMenu>
    {editorPair && (
      <TransitionEditorDialog
        key={pairKey(editorPair.from.track.id, editorPair.to.track.id)}
        open
        setId={editorPair.setId}
        from={editorPair.from}
        to={editorPair.to}
        transition={editorPair.transition}
        onClose={closeEditor}
        onSaved={t => setTransitions(current => ({ ...current, [pairKey(t.from_track_id, t.to_track_id)]: t }))}
      />
    )}
  </>);
}
