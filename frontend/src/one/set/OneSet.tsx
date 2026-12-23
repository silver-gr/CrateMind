/**
 * The active set at the right of the list: today's own column (components/library/SetSplitColumn.tsx) with its tools and drawers.
 * It writes what it writes in today's design. Closed it is not mounted, so the keys and the knob have nothing to land on, and a
 * running mix goes on.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import ActiveSetPanel from "../../components/library/ActiveSetPanel";
import LibraryCrates from "../../components/library/LibraryCrates";
import SetPaneDrawer from "../../components/library/SetPaneDrawer";
import SetSplitColumn from "../../components/library/SetSplitColumn";
import { focusBrowseList, getBrowseSelected, moveBrowse } from "../../lib/browseTarget";
import { BPM_UPDATED } from "../../lib/bpmUpdates";
import { PROFILE_UPDATED } from "../../lib/fastRating";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { blankList } from "../../lib/libraryListCache";
import type { PaneDrawerId, PaneLayout } from "../../lib/librarySplit";
import { useTrackMenu } from "../../lib/menus/useTrackMenu";
import { setOne, useOne } from "../../lib/onePrefs";
import { isSplitShortcut } from "../../lib/pagePanels";
import { setPref } from "../../lib/prefs";
import { followRemovalInMix } from "../../lib/removedTracks";
import { isMacPlatform } from "../../lib/settingsWindow";
import { useTrackDrop } from "../../lib/trackDrag";
import type { Track } from "../../lib/types";
import { useSetTrackAddition } from "../../lib/useSetTrackAddition";
import { visualsOpen } from "../../lib/visuals";
import { isPopOpen } from "../blocks/pop";
import { Word } from "../blocks/word";
import { activePane, paneChanged, registerPane, useCurrentRow } from "../keys";
import { menuLoads } from "../loadDeck";
import { OneRegion } from "../OneRegion";
import { openSet } from "../routes";
import { openStep } from "../steps";
import { useOneLayout } from "../useLayout";
import { activeSetNow, readSets, setsChanged, upsertSet, useActiveSet, useCatalogue, useCatalogueReader } from "./catalogue";
import "./set.css";

export { useActiveSet };

// ---- Adding ----------------------------------------------------------------------------------------------------------------

type OneByOne = <T>(run: () => Promise<T>) => Promise<T>;
let add: ((tracks: readonly Track[]) => Promise<void>) | null = null;
/** At the end of the set that is active at the press. A track that is already there asks today's question. */
export const addToSet = (tracks: readonly Track[]): Promise<void> => add?.(tracks) ?? Promise.resolve();

/** One after the other: the shared hook drops a second addition while the first is out, so a quick second «S» would be lost. */
function useAdditions(open: boolean) {
  const { addToSet: addOne, addManyToSet, duplicateDialog } = useSetTrackAddition();
  const { state } = useCatalogue();
  const live = useRef({ addOne, addManyToSet, state, open });
  live.current = { addOne, addManyToSet, state, open };
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const [oneByOne] = useState((): OneByOne => run => {
    const mine = last.current.then(run);
    last.current = mine.catch(() => {});
    return mine;
  });
  useLayoutEffect(() => {
    add = async tracks => {
      const set = activeSetNow();
      if (!set) {
        toast.info(live.current.state === "ready" ? "Δεν υπάρχει set. Φτιάξε ένα με «Νέο set»." : "Τα sets δεν έχουν φορτωθεί ακόμη.");
        return;
      }
      if (!tracks.length) return;
      await oneByOne(async () => {
        const { addOne, addManyToSet } = live.current, [first] = tracks;
        // Its own name: the column may be closed.
        if (tracks.length === 1) {
          if (!await addOne(set.id, first.id)) return;
          toast.success(`Προστέθηκε «${first.title || first.file_name}» στο «${set.title}»`);
        } else {
          const added = await addManyToSet(set.id, tracks.map(track => track.id));
          if (added === null) return;
          if (added === 0) { toast.info(`Όλα υπάρχουν ήδη στο «${set.title}»`); return; }
          toast.success(`Προστέθηκαν ${added} στο «${set.title}»`);
        }
        // An open column hands the new order to the running mix by itself.
        if (!live.current.open) await followRemovalInMix([set.id]);
      });
    };
    return () => { add = null; };
  }, [oneByOne]);
  return { oneByOne, live, duplicateDialog };
}

// ---- The column ------------------------------------------------------------------------------------------------------------

/** Today's name in `useBrowseList`. */
const PANE = "library-set";
const NOTHING = () => {};
const chooseSet = (id: number) => setPref("setsLastId", id);
const dropped = (track: Track) => addToSet([track]);
const openCrate = (q: string) => openStep(`/library?q=${encodeURIComponent(q)}`);
const importedSet = (id: number) => { readSets(); openSet(id); };

/** A set row's track lacks its ratings; the list of the whole collection has them, once it was read, and follows every one. */
function currentRow(): Track | null {
  const track = getBrowseSelected();
  return track && (blankList()?.rows.find(row => row.id === track.id) ?? track);
}

/** Asked in here, so that a step in the list renders this drawer only. */
function Analysis({ openTrack }: { openTrack: (id: number) => void }) {
  const { sets, state } = useCatalogue();
  return (
    <div className="scroll-fade-y cm-no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
      <ActiveSetPanel shown sets={sets} setsState={state} onRetrySets={readSets} activeSetId={useActiveSet()?.id ?? null} selectedTrack={useCurrentRow()} onOpenTrack={openTrack} />
    </div>
  );
}

/** Today's list of sets and the tools' menus give the focus back to their button, and there it would keep J, K and the ratings from
 *  the row: after the mouse the pane has it. A drawer keeps it, for its Esc. */
function usePaneAfterMouse(box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let byKey = true;
    const opened = (event: Event) => {
      if (box.current?.contains(event.target as Node) || (event as KeyboardEvent).key === "Tab") byKey = event.type === "keydown";
    };
    const landed = ({ target }: FocusEvent) => {
      const at = target as Element;
      if (byKey || !box.current?.contains(at) || !at.matches('[role="combobox"], [aria-haspopup]') || at.closest("[data-set-pane-drawer]") || hasOpenSurface()) return;
      activePane()?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", opened, true);
    window.addEventListener("keydown", opened, true);
    window.addEventListener("focusin", landed);
    return () => {
      window.removeEventListener("pointerdown", opened, true);
      window.removeEventListener("keydown", opened, true);
      window.removeEventListener("focusin", landed);
    };
  }, [box]);
}

function Column({ room, addTo }: { room: number; addTo: (setId: number, trackId: number) => Promise<boolean> }) {
  const { sets, state } = useCatalogue();
  const activeSetId = useActiveSet()?.id ?? null;
  const box = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<PaneDrawerId | null>(null);
  const [layout, setLayout] = useState<PaneLayout>({ mode: null, covered: false });
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const { menu, dialogs } = useTrackMenu({ currentSetId: activeSetId, sets, onSetCreated: readSets, ...menuLoads });

  const openTrack = useCallback((id: number) => { setCur(id); focusBrowseList(PANE); }, []);
  usePaneAfterMouse(box);
  const toggleDrawer = useCallback((id: PaneDrawerId) => setDrawer(now => (now === id ? null : id)), []);
  const closeDrawer = () => {
    const inside = document.activeElement?.closest("[data-set-pane-drawer]");
    if (inside && box.current?.contains(inside)) box.current.querySelector<HTMLElement>(`button[aria-controls="${inside.id}"]`)?.focus({ preventScroll: true });
    setDrawer(null);
  };

  // While a drawer covers the rows, the keys and the knob are the list's.
  const { covered, mode } = layout;
  useLayoutEffect(() => {
    if (covered) return;
    return registerPane(PANE, { step: moveBrowse, edge: to => moveBrowse(to === "first" ? -1e6 : 1e6), current: currentRow, element: () => box.current });
  }, [covered]);
  useEffect(paneChanged, [cur, sets, activeSetId]);
  useEffect(() => {
    window.addEventListener(PROFILE_UPDATED, paneChanged);
    window.addEventListener(BPM_UPDATED, paneChanged);
    return () => { window.removeEventListener(PROFILE_UPDATED, paneChanged); window.removeEventListener(BPM_UPDATED, paneChanged); };
  }, []);

  return (
    // The wheel scrolls the set and stops here: scrolling must not change which track a key means. A window's own wheel passes by.
    <div ref={box} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none"
      onWheelCapture={event => { if (event.currentTarget.contains(event.target as Node)) event.stopPropagation(); }}>
      <SetSplitColumn room={room} sets={sets} setsState={state} activeSetId={activeSetId} onActiveSetChange={chooseSet} onSetUpsert={upsertSet}
        onRetrySets={readSets} onSetsChanged={setsChanged} trackMenu={menu} selectedTrackId={cur} onOpenTrack={openTrack} addToSet={addTo}
        onDropTrack={dropped} onPlay={menuLoads.play} paneDrawer={drawer} onPaneDrawer={toggleDrawer} drawerHost={setHost} onPaneLayout={setLayout}
        pickerPending={false} onPickerAck={NOTHING} />
      {host && drawer && mode && createPortal(
        <SetPaneDrawer id={drawer} open mode={mode} onClose={closeDrawer}>
          {drawer === "crates" ? <LibraryCrates bare active revision={0} canSave={false} onSave={NOTHING} onOpen={openCrate} onImportedSet={importedSet} /> : (
            <Analysis openTrack={openTrack} />
          )}
        </SetPaneDrawer>, host)}
      {dialogs}
    </div>
  );
}

/** Mounted once and always; it takes its place by itself. */
export function OneSet() {
  const g = useOneLayout();
  const { setOpen } = useOne();
  useCatalogueReader();
  const { oneByOne, live, duplicateDialog } = useAdditions(setOpen);
  const addTo = useCallback((setId: number, trackId: number) => oneByOne(() => live.current.addOne(setId, trackId)), [oneByOne, live]);
  // ⌘\, in text fields too, as in today's design.
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isSplitShortcut(event, mac) || hasOpenSurface() || visualsOpen() || isPopOpen()) return;
      event.preventDefault();
      setOne({ setOpen: !setOpen });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setOpen]);
  return (
    <>
      {g.set && <OneRegion name="Set" zone="set" box={g.set} origin={{ x: 0, y: g.title }}><Column room={g.set.w} addTo={addTo} /></OneRegion>}
      {duplicateDialog}
    </>
  );
}

const KEYS = "⌘\\";
/** The word at the right end of the list's head: which set there is, and the only way of the mouse to open and close it. */
export function SetWord() {
  const { setOpen } = useOne();
  const active = useActiveSet(), { big } = useOneLayout();
  const { over, handlers } = useTrackDrop(dropped);
  const toggle = () => setOne({ setOpen: !setOpen });
  // In a small window the caps would take the room of the order's word.
  if (setOpen) return <Word small text="Κλείσιμο set" keys={big ? KEYS : undefined} onClick={toggle}>Κλείσιμο set</Word>;
  const title = active?.title ?? "Set", count = active ? ` ${active.count}` : "";
  return (
    <Word small text={title + count} keys={KEYS} title={`Άνοιγμα set${active ? `: ${title}` : ""}`} on={over} onClick={toggle} {...handlers}>
      <span className="block max-w-[180px] truncate"><span className="text-cm-text">{title}</span>{count}</span>
    </Word>
  );
}
