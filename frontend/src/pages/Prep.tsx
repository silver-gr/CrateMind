// «Γρήγορη προετοιμασία» (/prep, DJ profile): walks a list of tracks one at a time and makes each gig-ready with one key
// per fix. The bar line and the suggested cues of pads 5–8 are written only through the decks' own stores (the user's
// downbeat, the track's cues and pad layout), so a deck holding the track, the measured facts and the lists follow.
// Logic in lib/prepQueue.ts; nothing plays by itself (a deck is loaded paused, on request).
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { PrepList, PrepTrackView } from "../components/prep/PrepViews";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/EmptyState";
import { LoadingLine } from "../components/ui/LoadingLine";
import { PageHeader } from "../components/ui/PageHeader";
import { api } from "../lib/api";
import { buildBeatGrid, snapToBar, timeAfterBars, useBeatGridDtoState, type BeatGrid } from "../lib/beatGrid";
import { loadCuePadSlots, useCuePadLayout } from "../lib/cuePads";
import { Check, ListCheck } from "../lib/icons";
import { isTypingTarget } from "../lib/keyboardGuard";
import { errorStatus } from "../lib/labels";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { seekWhenLoaded } from "../lib/loadSettings";
import { deckTransportOf } from "../lib/mix/deckTransport";
import { detailTrack } from "../lib/menus/useTrackMenu";
import { usePlayer, type DeckId } from "../lib/player";
import { useCueRules } from "../lib/padGhosts";
import { preferenceStorage } from "../lib/preferenceStorage";
import {
  acceptedDownbeat, advance, bassBeatInBar, bassDownbeat, dropHandedTracks, followList, goTo, handedTracks, keepSuggested,
  parsePrepSource, prepKeyAction, prepNeeds, prepSessions as sessions, PREP_DEFAULT_QUERY, PREP_MAX, progress, referenceTime,
  prepEndCounts, reopenSkipped, shiftedDownbeat, sourceKey, storeKeepIo, undoKeep, type PrepAction, type PrepSession, type PrepSource,
} from "../lib/prepQueue";
import { effectiveBpm } from "../lib/tempo";
import { useDownbeat } from "../lib/trackDownbeat";
import { cachedTrackCues, useTrackCues } from "../lib/trackCues";
import { cueSuggestions, structureDuration } from "../lib/trackStructure";
import { useTrackStructureState } from "../lib/trackStructureStore";
import type { Track } from "../lib/types";

type ListState = { key: string; title: string; tracks: Track[]; cut: boolean } | { key: string; error: string | null };
type Actions = Partial<Record<PrepAction | "reset", () => void>>;

const UNDO_MS = 8000;

async function readList(source: PrepSource, signal: AbortSignal): Promise<{ title: string; tracks: Track[]; cut: boolean }> {
  if (source.kind === "set") {
    const { set, tracks } = await api.getSet(source.setId);
    const seen = new Set<number>();
    const unique = tracks.map(row => row.track).filter(t => !seen.has(t.id) && !!seen.add(t.id));
    return { title: `Set «${set.title}»`, tracks: unique.slice(0, PREP_MAX), cut: unique.length > PREP_MAX };
  }
  if (source.kind === "tracks") {
    const cut = !!source.cut;
    const handed = handedTracks<Track>(source.ids);
    if (handed) return { title: "Επιλογή από τα Αρχεία", tracks: handed, cut };
    const tracks: Track[] = [];
    for (let i = 0; i < source.ids.length; i += 8) {
      if (signal.aborted) throw new Error("aborted");   // the page left or the list changed: no more requests
      // A track that left the library (404) is dropped; any other failure fails the list rather than shrinking it.
      const part = await Promise.all(source.ids.slice(i, i + 8).map(id => api.getTrack(id).then(detailTrack, (error: unknown) => {
        if (errorStatus(error) === 404) return null;
        throw error;
      })));
      tracks.push(...part.filter((t): t is Track => t != null));
    }
    return { title: "Επιλογή από τα Αρχεία", tracks, cut };
  }
  const tracks = await api.listTracks(source.q, PREP_MAX);
  return {
    title: source.q === PREP_DEFAULT_QUERY ? "Χρειάζονται downbeat" : `Αναζήτηση: ${source.q}`,
    tracks, cut: tracks.length >= PREP_MAX,
  };
}

export default function Prep() {
  const location = useLocation();
  const source = useMemo(() => parsePrepSource(location.search), [location.search]);
  const key = sourceKey(source);
  const [list, setList] = useState<ListState | null>(null);
  const [session, setSessionState] = useState<PrepSession | null>(null);
  const [reload, setReload] = useState(0);
  const actions = useRef<{ page: Actions; track: Actions }>({ page: {}, track: {} });

  // A removal elsewhere: the list is read again (forgetRemovedTracks has already dropped the ids from the walk).
  useEffect(() => {
    const onRemoved = () => setReload(n => n + 1);
    window.addEventListener(TRACKS_REMOVED, onRemoved);
    return () => window.removeEventListener(TRACKS_REMOVED, onRemoved);
  }, []);

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    setList(null);
    setSessionState(null);
    readList(source, abort.signal).then(
      found => {
        if (!active) return;
        if (source.kind === "tracks") dropHandedTracks();
        setList({ key, ...found });
        const next = followList(sessions.get(key), found.tracks.map(t => t.id));
        sessions.set(key, next);
        setSessionState(next);
      },
      error => { if (active) setList({ key, error: error instanceof Error && error.message ? error.message : null }); },
    );
    return () => { active = false; abort.abort(); };
  }, [key, source, reload]);

  const setSession = (next: PrepSession) => { sessions.set(key, next); setSessionState(next); };
  const loaded = list && list.key === key && "tracks" in list ? list : null;
  const byId = useMemo(() => new Map(loaded?.tracks.map(t => [t.id, t]) ?? []), [loaded]);
  const currentId = session && session.at >= 0 ? session.ids[session.at] : null;
  const current = currentId != null ? byId.get(currentId) ?? null : null;
  const counts = loaded && session ? progress(session) : null;

  // «Επόμενο» is the track's own action (it marks the track done only when nothing is missing); «Παράλειψη» is the page's.
  actions.current.page = session && current ? { skip: () => setSession(advance(session, "skipped")) } : {};
  const notReady = counts ? counts.skipped + counts.checked : 0;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      const action = prepKeyAction({ code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, targetTag: (e.target as HTMLElement | null)?.tagName });
      if (!action || isTypingTarget(e.target)) return;
      const run = actions.current.page[action] ?? actions.current.track[action];
      if (!run) return;
      e.preventDefault();
      run();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const subtitle = "Ένα κομμάτι τη φορά: έλεγξε την αρχή του bar και κράτα τα προτεινόμενα cues, με ένα πλήκτρο το καθένα. Φόρτωσε το κομμάτι σε ένα deck για να το ακούσεις.";
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col @container/prep">
      <PageHeader icon={ListCheck} title="Γρήγορη προετοιμασία"
        count={counts ? `${counts.total - counts.left} από ${counts.total}` : null}
        subtitle={loaded ? <><span className="text-cm-text">{loaded.title}</span> · {subtitle}</> : subtitle} />
      {!list || list.key !== key ? <LoadingLine label="Φόρτωση λίστας…" />
        : "error" in list ? <p role="alert" className="px-6 py-5 text-sm text-cm-rose">{list.error ? `Η λίστα δεν φορτώθηκε: ${list.error}` : "Η λίστα δεν φορτώθηκε."}</p>
        : list.tracks.length === 0 ? (
          <div className="px-6 py-5">
            <EmptyState icon={ListCheck} title="Δεν υπάρχει τίποτα να ετοιμάσεις">
              {source.kind === "query" && source.q === PREP_DEFAULT_QUERY
                ? "Κανένα κομμάτι δεν χρειάζεται downbeat. Άνοιξε τη γρήγορη προετοιμασία από ένα set στο «Χτίσιμο set» ή από μια επιλογή στα «Αρχεία»."
                : "Η λίστα είναι άδεια."}
            </EmptyState>
          </div>
        ) : session && (
          <div className="flex min-h-0 flex-1 flex-col @3xl/prep:flex-row">
            <PrepList tracks={list.tracks} session={session} cut={list.cut} onPick={i => setSession(goTo(session, i))} />
            <section aria-label="Track" className="relative min-h-0 min-w-0 flex-1 border-t border-cm-border @3xl/prep:border-t-0 @3xl/prep:border-l">
              <div className="scroll-fade-y absolute inset-0 overflow-y-auto px-6 py-5 pb-24">
                {current ? (
                  <PrepTrack key={current.id} track={current} actions={actions}
                    position={`${session.at + 1} / ${session.ids.length}`}
                    onNext={ready => setSession(advance(session, ready ? "done" : "checked"))} onSkip={() => setSession(advance(session, "skipped"))} />
                ) : (
                  <EmptyState icon={Check} title="Τέλος της λίστας"
                    action={notReady > 0 ? <Button type="button" size="sm" variant="outline" onClick={() => setSession(reopenSkipped(session))}>Ξανά όσα δεν είναι έτοιμα</Button> : undefined}>
                    {counts ? `${prepEndCounts(counts)} ` : null}Ό,τι άλλαξες είναι ήδη αποθηκευμένο.{" "}
                    <Link to="/sets" className="text-cm-cyan underline-offset-4 hover:underline">Στο Χτίσιμο set</Link>
                  </EmptyState>
                )}
              </div>
            </section>
          </div>
        )}
    </div>
  );
}

function PrepTrack({ track, actions, position, onNext, onSkip }: {
  track: Track; actions: MutableRefObject<{ page: Actions; track: Actions }>; position: string; onNext(ready: boolean): void; onSkip(): void;
}) {
  const id = track.id;
  const { load } = usePlayer();
  const dto = useBeatGridDtoState(id);
  const downbeat = useDownbeat(id);
  const structure = useTrackStructureState(id);
  const cueState = useTrackCues(id);
  const layout = useCuePadLayout(id, cueState.cues, cueState.loaded);
  const bpm = effectiveBpm(track);
  const duration = track.duration != null && track.duration > 0 ? track.duration : structure ? structureDuration(structure.sections) : 0;
  const entry = cueState.cues.find(c => c.kind === "entry")?.position_ms;
  const grid = useMemo<BeatGrid | null | undefined>(
    () => (dto === undefined || !downbeat.ready ? undefined : buildBeatGrid(dto, bpm, entry != null ? entry / 1000 : null, downbeat.value)),
    [dto, downbeat.ready, downbeat.value, bpm, entry]);
  const rules = useCueRules();
  const suggestions = useMemo(() => (grid && structure ? cueSuggestions(structure, grid, duration, rules) : []), [grid, structure, duration, rules]);
  const cuesFailed = !!cueState.error && !cueState.loaded;
  const needs = prepNeeds({ grid, downbeatReady: downbeat.ready, downbeatFailed: downbeat.failed, structure, suggestions, cues: cueState.cues, cuesLoaded: cueState.loaded, cuesFailed, slots: layout.slots });
  const refS = grid ? referenceTime(grid, structure) : null;
  const bassBeat = bassBeatInBar(grid, structure);
  const [keeping, setKeeping] = useState(false);
  const canMoveBar = !!grid && needs.bar !== "none" && needs.bar !== "loading";

  function writeDownbeat(next: number | null, message: string) {
    const before = downbeat.value;
    void (next == null ? downbeat.reset() : downbeat.set(next)).then(ok => {
      if (!ok) return;   // the store rolled back and said why
      toast.success(message, {
        id: `prep-downbeat-${id}`, duration: UNDO_MS,
        action: { label: "Αναίρεση", onClick: () => void (before == null ? downbeat.reset() : downbeat.set(before)) },
      });
    });
  }

  const cueIo = () => storeKeepIo(id, {
    read: () => cachedTrackCues(id),
    known: cueState.cues,
    slots: cues => loadCuePadSlots(preferenceStorage, id, [...cues]),
    createCue: cueState.createCue,
    deleteCue: cueState.deleteCue,
    assign: layout.assign,
  });

  async function keep() {
    if (keeping || !needs.keep.length || needs.cuesWait) return;
    setKeeping(true);
    try {
      const { kept, failed } = await keepSuggested(cueIo(), needs.keep);
      if (failed) toast.error(failed === 1 ? "Ένα cue δεν αποθηκεύτηκε." : `${failed} cues δεν αποθηκεύτηκαν.`);
      if (!kept.length) return;
      const pads = kept.map(k => k.slot + 1).join(", ");
      toast.success(kept.length === 1 ? `Κρατήθηκε 1 cue (pad ${pads})` : `Κρατήθηκαν ${kept.length} cues (pads ${pads})`, {
        id: `prep-cues-${id}`, duration: UNDO_MS,
        action: {
          label: "Αναίρεση",
          onClick: () => void undoKeep(cueIo(), kept).then(({ removed, failed: lost }) => {
            if (lost) toast.error("Κάποια cues δεν αφαιρέθηκαν.");
            else if (!removed) toast("Τα cues είχαν ήδη αφαιρεθεί.", { id: `prep-cues-${id}` });
            else toast(removed === 1 ? "Αφαιρέθηκε 1 cue" : `Αφαιρέθηκαν ${removed} cues`, { id: `prep-cues-${id}` });
          }),
        },
      });
    } finally { setKeeping(false); }
  }

  function loadOnDeck(deck: DeckId) {
    const at = grid && refS != null ? Math.max(0, timeAfterBars(grid, snapToBar(grid, refS, "nearest"), -4)) : null;
    const transport = deckTransportOf(deck);
    if (at != null && transport?.trackId === id && transport.ready && !transport.playing) { transport.seekTo(at); return; }
    if (!load(deck, track, { play: false, ifIdle: true, placed: at != null ? "seek" : undefined })) { toast(`Το Deck ${deck} παίζει — δεν φορτώθηκε`); return; }
    // The decks' own start-point wait: a newer load, a transition owner, a media error or a deck moved meanwhile ends it.
    if (at != null) seekWhenLoaded(deck, id, Promise.resolve(at));
  }

  const bassTarget = grid && structure && bassBeat != null && bassBeat !== 1 ? bassDownbeat(grid, structure) : null;
  const own: Actions = {
    accept: canMoveBar && refS != null && grid ? () => writeDownbeat(acceptedDownbeat(grid, refS, duration), "Η αρχή του bar επιβεβαιώθηκε") : undefined,
    earlier: canMoveBar && refS != null && grid ? () => writeDownbeat(shiftedDownbeat(grid, refS, -1, duration), "Αρχή του bar ένα beat νωρίτερα") : undefined,
    later: canMoveBar && refS != null && grid ? () => writeDownbeat(shiftedDownbeat(grid, refS, 1, duration), "Αρχή του bar ένα beat αργότερα") : undefined,
    bass: canMoveBar && bassTarget != null ? () => writeDownbeat(bassTarget, "Το 1 του bar μπήκε εκεί που μπαίνει το μπάσο") : undefined,
    reset: downbeat.value != null ? () => writeDownbeat(null, "Η αρχή του bar γύρισε στο grid") : undefined,
    keep: needs.keep.length && !needs.cuesWait && !keeping ? () => void keep() : undefined,
    next: () => onNext(needs.ready),
    deckA: () => loadOnDeck("A"),
    deckB: () => loadOnDeck("B"),
  };
  // The keys reach this track's actions: set after every commit (so React's development double effect sets them again),
  // and cleared only while they are still this render's own.
  useEffect(() => {
    actions.current.track = own;
    return () => { if (actions.current.track === own) actions.current.track = {}; };
  });
  const run = (a: PrepAction | "reset") => own[a]?.();

  return (
    <PrepTrackView track={track} position={position} needs={needs} grid={grid} structure={structure} duration={duration} bpm={bpm}
      cues={cueState.cues} cueError={cueState.error && !cueState.loaded ? cueState.error : null} downbeatValue={downbeat.value}
      bassTarget={bassTarget} bassBeat={bassBeat} refS={refS} keeping={keeping} run={run} onNext={() => onNext(needs.ready)} onSkip={onSkip} />
  );
}
