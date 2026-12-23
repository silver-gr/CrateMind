/** Everything the list shows, from its address: what it reads, in which order and groups, and how each row follows the reference. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { ANALYSIS_FINISHED, BPM_UPDATED, applyBpmFields, queryFollowsUpdate, type BpmUpdatedDetail } from "../../lib/bpmUpdates";
import { patchTrackProfile } from "../../lib/fastRating";
import { hasSortToken } from "../../lib/libraryExtras";
import { initialFolding, toggleFolding, type GroupFolding } from "../../lib/libraryGrouping";
import { loadCapped, type CappedList } from "../../lib/libraryLimit";
import { beginBlankFetch, blankList, storeBlankList } from "../../lib/libraryListCache";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../../lib/libraryRemoval";
import { METADATA_IMPORTED } from "../../lib/metadataImport";
import { usePref } from "../../lib/prefs";
import { PROFILE_UPDATED, type ProfileUpdatedDetail } from "../../lib/profileUpdates";
import { readWithTimeout } from "../../lib/readWithTimeout";
import type { SearchMembership, Track } from "../../lib/types";
import { readListAddress, writeListAddress, type ListAddress } from "../address";
import { changeStep, currentStep } from "../steps";
import { arrange, keepSame, rankByFit, unfold } from "./arrange";
import { useFit, useReference, type Fit, type Reference } from "./fit";
import { useSource, type Source } from "./sources";

export type OneRow = { kind: "header"; groupId: string; label: string; count: number; collapsed: boolean } | { kind: "track"; index: number };

export interface ListRows {
  /** Null while the name of a crate or a set is read. */
  source: Source | null;
  /** The tracks that show, in order; `rows` has the groups' lines between them and points into it. */
  view: readonly Track[]; rows: readonly OneRow[];
  /** In groups: every track in order, those of a folded group too. */
  order: readonly Track[] | null;
  /** How many there are on the server, null when only the first came. */
  total: number | null; seconds: number;
  /** The old rows stay until the answer. */
  loading: boolean; failed: boolean; retry(): void;
  /** A new object with each answer. «typed»: to what he typed, so its first row becomes the current one; «quiet»: the same list read
   *  again, or ordered again after another reference. */
  answer: { by: "typed" | "step" | "quiet" } | null;
  toggleGroup(id: string): void;
  /** Every key in the field; the list is asked 150 ms after the last one. */
  typed(text: string): void;
  /** What he typed is not in the rows yet: asks at once, true when they stand; false when another key, a failure or no row came.
   *  It answers after the layout effects of the render that shows them: whoever keeps the current row has moved it by then. */
  waiting(): Promise<boolean> | null;
  ref: Reference | null; fit: Fit;
}

const TYPING_MS = 150;
/** The collection in memory follows every event of this screen, so it is not read again each time the field is emptied. */
const FRESH_MS = 10 * 60_000;
const NONE: Track[] = [];

type Patch = (track: Track) => Track;
type Patches = Map<number, Patch>;
const patched = (tracks: Track[], patches: Patches): Track[] =>
  tracks.some(track => patches.has(track.id)) ? tracks.map(track => patches.get(track.id)?.(track) ?? track) : tracks;

/** What the last answer brought. A patch replaces `tracks` alone; `at` is another object when tracks came, went or changed places. */
interface Landed { at: object; source: Source; q: string; tracks: Track[]; total: number | null; answer: NonNullable<ListRows["answer"]> }
/** What he typed: `from` is the search that stood then, `timer` runs until the list is asked. */
interface Typing { src: string; from: string; q: string; timer: ReturnType<typeof setTimeout> | null; told: ((ok: boolean) => void)[] }
/** The order by «Μετά», made once for a list and a reference: a rating never moves a row under his hand. */
interface Rank { list: string; ref: number; places: ReadonlyMap<number, number> }

/** The search as the server gets it: words stand beside each other with «and». */
export const wholeQuery = ({ read }: Source, q: string): string => (read.kind === "query" ? [read.q, q].filter(Boolean).join(" ") : q);

/** Where the list stands, for what changes it from outside. */
export function here(): ListAddress {
  const [path, search = ""] = currentStep().split("?");
  return readListAddress(path, search) ?? { src: "all", q: "", order: null, group: "none" };
}

const ask = (query: string, signal: AbortSignal): Promise<CappedList> => loadCapped(query,
  (q, limit) => readWithTimeout(own => api.listTracks(q, limit, 0, undefined, own), signal),
  q => readWithTimeout(own => api.trackCount(q, undefined, own), signal));

/** The same array while every element is. */
function useSame<T>(next: readonly T[]): readonly T[] {
  const kept = useRef(next);
  if (next.length !== kept.current.length || next.some((one, i) => one !== kept.current[i])) kept.current = next;
  return kept.current;
}

export function useListRows(a: ListAddress): ListRows {
  const q = a.q.trim();
  const [tries, setTries] = useState(0);
  const [again, setAgain] = useState(0);
  const found = useSource(a.src, tries);
  const source = typeof found === "string" ? null : found;
  const [landed, setLanded] = useState<Landed | null>(null);
  const [broken, setBroken] = useState(false);
  const failed = broken || found === "failed";
  const list = useRef<Landed | null>(null);
  const put = (next: Landed) => { list.current = next; setLanded(next); };
  const typing = useRef<Typing | null>(null);
  /** Written since the read that is out began: its answer is older. */
  const late = useRef<Patches>(new Map());
  const readOnce = useRef(false);
  /** The tracks of a set or of the last loads, for what he types into them. */
  const members = useRef<{ source: Source; ids: number[] } | null>(null);

  useEffect(() => { if (found === "gone") changeStep(writeListAddress({ ...here(), src: "all" })); }, [found]);

  // ---- One read at a time: another address or a newer read of this one ends it ----
  const land = (from: Source, tracks: Track[], total: number | null) => {
    const last = list.current, again = last?.source.id === from.id && last.q === q;
    const kept = keepSame(last?.tracks ?? NONE, patched(tracks, late.current));
    const typed = typing.current?.src === from.id && typing.current.q === q;
    put({
      at: again && kept === last.tracks ? last.at : {}, source: from, q, tracks: kept, total, answer: { by: again ? "quiet" : typed ? "typed" : "step" },
    });
  };
  useEffect(() => {
    if (!source) return;
    const query = wholeQuery(source, q), blank = source.read.kind === "query" && !query;
    const cached = blank ? blankList() : null, stands = list.current?.source.id === source.id && list.current.q === q;
    late.current = new Map();
    setBroken(false);
    if (cached && !stands) land(source, cached.rows, cached.total === undefined ? cached.rows.length : cached.total);
    if (cached && !cached.stale && readOnce.current && Date.now() - cached.at < FRESH_MS) return;
    const request = new AbortController(), { signal } = request;
    const read = async (): Promise<CappedList> => {
      if (blank) {
        const ticket = beginBlankFetch(), { rows, total } = await ask("", signal);
        signal.throwIfAborted();
        readOnce.current = true;
        return { rows: storeBlankList(keepSame(list.current?.tracks ?? NONE, rows), ticket, total), total };
      }
      if (source.read.kind === "query") return ask(query, signal);
      if (!q || members.current?.source !== source) {
        const rows = await source.read.load(signal);
        members.current = { source, ids: rows.map(track => track.id) };
        if (!q) return { rows, total: rows.length };
      }
      const { ids } = members.current!, { rows } = await ask(q, signal);
      const own = new Map(rows.map(track => [track.id, track])), all = new Set(ids);
      const kept = hasSortToken(q) ? rows.filter(track => all.has(track.id)) : ids.flatMap(id => own.get(id) ?? []);
      return { rows: kept, total: kept.length };
    };
    read().then(
      ({ rows, total }) => { if (!signal.aborted) land(source, rows, total); },
      () => {
        if (signal.aborted) return;
        setBroken(true);
        tell(false);
      });
    return () => request.abort();
  }, [source, q, again]);

  // ---- What he types ----
  const tell = (ok: boolean) => { const { current } = typing; if (current) current.told.splice(0).forEach(told => told(ok)); };
  const drop = () => { if (typing.current?.timer) clearTimeout(typing.current.timer); tell(false); typing.current = null; };
  const askTyped = () => {
    const now = typing.current!;
    if (now.timer) clearTimeout(now.timer);
    now.timer = null;
    now.from = now.q;
    changeStep(writeListAddress({ ...here(), q: now.q }));
  };
  const typed = useCallback((text: string) => {
    drop();
    const { src, q: from } = here(), next = text.trim(), asked = next === from.trim();
    if (asked && list.current?.source.id === src && list.current.q === next) return;
    typing.current = { src, from, q: next, timer: asked ? null : setTimeout(askTyped, TYPING_MS), told: [] };
  }, []);
  /** Read by functions that stay the same. */
  const state = useRef({ failed, unnamed: false });
  state.current = { failed, unnamed: found === "failed" };
  const retry = useCallback(() => (state.current.unnamed ? setTries : setAgain)(n => n + 1), []);
  const waiting = useCallback(() => {
    const now = typing.current;
    if (!now) return null;
    const answer = new Promise<boolean>(resolve => { now.told.push(resolve); });
    if (now.timer) askTyped(); else if (state.current.failed) retry();
    return answer;
  }, []);
  // He went to another list in the middle of a word.
  useEffect(() => {
    const now = typing.current;
    if (now && (now.src !== a.src || (now.q !== q && now.from !== a.q))) drop();
  }, [a.src, a.q]);
  useEffect(() => drop, []);

  // ---- What changes while it stands: patches of one moment in one pass (a bulk edit tells each track) ----
  useEffect(() => {
    let patches: Patches = new Map();
    const apply = () => {
      const { current } = list, now = patches;
      patches = new Map();
      const tracks = patched(current?.tracks ?? NONE, now);
      if (current && tracks !== current.tracks) put({ ...current, tracks });
    };
    const patch = (id: number, change: Patch) => {
      if (patches.size === 0) queueMicrotask(apply);
      for (const all of [patches, late.current]) {
        const before = all.get(id);
        all.set(id, before ? track => change(before(track)) : change);
      }
    };
    const reread = () => setAgain(n => n + 1);
    const heard: Record<string, (detail: never) => void> = {
      [PROFILE_UPDATED]: ({ trackId, patch: fields }: ProfileUpdatedDetail) => { if (fields) patch(trackId, track => patchTrackProfile(track, fields)); },
      [BPM_UPDATED]: ({ trackId, fields }: BpmUpdatedDetail) => {
        patch(trackId, track => applyBpmFields(track, fields));
        const { current } = list;
        if (current && current.source.id !== "untagged" && queryFollowsUpdate(wholeQuery(current.source, current.q), fields)) reread();
      },
      [TRACKS_REMOVED]: ({ trackIds }: TracksRemovedDetail) => {
        const { current } = list, gone = new Set(trackIds);
        const tracks = current?.tracks.filter(track => !gone.has(track.id));
        if (current && tracks && tracks.length < current.tracks.length)
          put({ ...current, at: {}, tracks, total: current.total && current.total - (current.tracks.length - tracks.length) });
      },
      [ANALYSIS_FINISHED]: reread, [METADATA_IMPORTED]: reread,
    };
    const hear = (event: Event) => heard[event.type]((event as CustomEvent).detail as never);
    for (const type of Object.keys(heard)) window.addEventListener(type, hear);
    return () => { for (const type of Object.keys(heard)) window.removeEventListener(type, hear); };
  }, []);

  // ---- Crates as groups: their tracks are asked for only then ----
  const [crates, setCrates] = useState<SearchMembership[] | null>(null);
  const byCrate = a.group === "crates";
  useEffect(() => {
    if (!byCrate) return;
    let live = true;
    api.searchMembership().then(rows => { if (live) setCrates(rows); }, () => {
      if (live && !crates) toast.error("Δεν ήταν δυνατή η φόρτωση των crates για την ομαδοποίηση");
    });
    return () => { live = false; };
  }, [byCrate, again]);
  const group = byCrate && !crates ? "none" : a.group;

  // ---- Order and groups: made when a list lands or he asks for others, never by a rating ----
  const tracks = landed?.tracks ?? NONE, query = landed ? wholeQuery(landed.source, landed.q) : "";
  const order = hasSortToken(query) ? null : a.order;
  const ref = useReference();
  const ids = useMemo(() => tracks.map(track => track.id), [landed?.at]);
  const { scores, ready, failed: unscored } = useFit(ref, ids);
  const rank = useRef<Rank | null>(null);
  const awaited = useRef(false);
  const byFit = order?.key === "fit";
  if (!byFit) rank.current = null;
  else if (ref && ready && landed) {
    const name = `${landed.source.id} ${order.dir} ${query}`;
    if (rank.current?.list !== name || rank.current.ref !== ref.id) {
      awaited.current = rank.current?.list !== name;
      rank.current = { list: name, ref: ref.id, places: rankByFit(tracks, ref.id, scores, order.dir) };
    }
  }
  const places = rank.current?.places ?? null;
  const [keyFormat] = usePref("keyFormat");
  const arranged = useMemo(() => arrange(tracks, order, places, group, { profile: "dj", keyFormat, crates: crates ?? [], appliedQuery: query }),
    [landed?.at, order?.key, order?.dir, places, group, crates, keyFormat]);
  const [folded, setFolded] = useState<GroupFolding>(() => initialFolding("none"));
  const folding = folded.key === group ? folded : initialFolding(group);
  const shown = useMemo(() => unfold(arranged, folding), [arranged, folded, group]);
  const view = useSame(useMemo(() => shown.view.map(i => tracks[i]), [shown, tracks]));
  const all = useSame(useMemo(() => shown.order?.map(i => tracks[i]) ?? NONE, [shown, tracks]));
  const seconds = useMemo(() => tracks.reduce((sum, { duration }) => sum + (duration ?? 0), 0), [landed?.at]);
  const toggleGroup = useCallback((id: string) => setFolded(now => toggleFolding(now.key === group ? now : initialFolding(group), id)), [group]);

  // ---- What the rows that stand now answer ----
  const how = `${a.order?.key} ${a.order?.dir} ${group}`;
  const told = useRef<{ landed: ListRows["answer"]; how: string; places: typeof places; answer: ListRows["answer"] }>({ landed: null, how, places, answer: null });
  const last = told.current;
  if (landed && (last.landed !== landed.answer || last.how !== how || last.places !== places)) {
    const by = last.landed !== landed.answer ? landed.answer.by : last.how !== how ? "step" : awaited.current ? last.answer!.by : "quiet";
    told.current = { landed: landed.answer, how, places, answer: { by } };
  }
  const { answer } = told.current;
  const due = byFit && ref !== null && !ready && !unscored;
  useEffect(() => {
    const now = typing.current;
    if (!now || now.timer || due || landed?.source.id !== now.src || landed.q !== now.q) return;
    tell(view.length > 0);
    typing.current = null;
  }, [answer, due]);

  const fit = useMemo(() => ({ scores, ready }), [scores, ready]);
  return {
    source, view, rows: shown.rows, order: shown.order && all, total: landed?.total ?? null, seconds, answer,
    loading: !failed && (!source || landed?.source.id !== source.id || landed.q !== q), failed, retry, toggleGroup, typed, waiting, ref, fit,
  };
}
