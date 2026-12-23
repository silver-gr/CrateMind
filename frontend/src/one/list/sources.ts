/** What the list can show: the collection, a ready filter, a crate, a set, the last loads. */
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { patchTrackProfile } from "../../lib/fastRating";
import { QUALITY_SUSPECT_QUERY } from "../../lib/fileQuality";
import { errorStatus } from "../../lib/labels";
import { blankList } from "../../lib/libraryListCache";
import { usePref, type Prefs } from "../../lib/prefs";
import { libraryPresets } from "../../lib/profileCopy";
import { SET_CHANGED, type SetChangedDetail } from "../../lib/setChanges";
import type { Profile, SavedSearch, Track } from "../../lib/types";

export interface Source {
  /** `src` of its address (address.ts). */
  id: string;
  name: string; count: number | null;
  read: { kind: "query"; q: string } | { kind: "tracks"; load(signal: AbortSignal): Promise<Track[]> };
}

const plain = (id: string, name: string, q: string): Source => ({ id, name, count: null, read: { kind: "query", q } });
const WHOLE = plain("all", "Συλλογή", "");
const WORK = [
  plain("untagged", "Χωρίς χαρακτηρισμό", "untagged"), plain("downbeat", "Χρειάζονται downbeat", "needs_downbeat"),
  plain("replace", "Αρχεία για αντικατάσταση", QUALITY_SUSPECT_QUERY), plain("missing", "Λείπει το αρχείο", "missing"),
];
const RECENT = "Πρόσφατα στα decks";

/** An unrated track has no profile. Its fields stand empty, not missing: a missing one would refuse to be taken back. */
const UNRATED: Partial<Profile> = {
  personal_status: null, energy: null, darkness: null, valence: null, melody: null, weirdness: null, set_role: null, psy_substyle: null,
};
type Single = { track: Track; profile: Profile | null };
/** A set's row and a single track come without their ratings: the collection's own row when it is in memory, else both put together. */
function asListed(): (id: number, single?: Single) => Track | undefined {
  const known = new Map(blankList()?.rows.map(row => [row.id, row]));
  return (id, single) => known.get(id) ?? (single && patchTrackProfile(single.track, { ...UNRATED, ...single.profile }));
}

/** The crates as last read, so that one picked from «Συλλογή ▾» opens at once. */
let crates: SavedSearch[] | null = null;
const readCrates = async (): Promise<SavedSearch[]> => (crates = await api.listSearches());

async function crateSource(id: number): Promise<Source | null> {
  const crate = crates?.find(one => one.id === id) ?? (await readCrates()).find(one => one.id === id);
  return crate ? { id: `crate:${id}`, name: crate.name, count: crate.count, read: { kind: "query", q: crate.query.trim() } } : null;
}

async function setSource(id: number): Promise<Source> {
  type Answer = Awaited<ReturnType<typeof api.getSet>>;
  const rowsOf = ({ tracks }: Answer): Track[] => {
    const listed = asListed();
    return [...new Map(tracks.map(row => [row.track.id, listed(row.track.id, row)!])).values()];
  };
  const answer = await api.getSet(id);
  // The name came with the tracks: the first read of them needs no second request.
  let first: Answer | null = answer;
  const load = async () => { const now = first ?? await api.getSet(id); first = null; return rowsOf(now); };
  return { id: `set:${id}`, name: answer.set.title, count: rowsOf(answer).length, read: { kind: "tracks", load } };
}

function recentSource(loads: Prefs["recentDeckLoads"]): Source {
  const load = async (): Promise<Track[]> => {
    const listed = asListed();
    const found = await Promise.allSettled(loads.map(async ({ id }) => listed(id) ?? listed(id, await api.getTrack(id))!));
    const broken = found.find(one => one.status === "rejected" && errorStatus(one.reason) !== 404);
    if (broken) throw (broken as PromiseRejectedResult).reason;
    return found.flatMap(one => (one.status === "fulfilled" ? [one.value] : []));
  };
  return { id: "recent", name: RECENT, count: loads.length, read: { kind: "tracks", load } };
}

/** `src`'s source; null while the name of a crate or a set is read, «gone» when there is none. Another `tries` reads a failed name again. */
export function useSource(src: string, tries: number): Source | "failed" | "gone" | null {
  const [found, setFound] = useState<{ src: string; source: Source | "failed" | "gone" } | null>(null);
  const [loads] = usePref("recentDeckLoads");
  const recent = useMemo(() => recentSource(loads), [loads]);
  const fixed = src === "recent" ? recent : [WHOLE, ...WORK].find(one => one.id === src);
  useEffect(() => {
    if (fixed) return;
    const [, kind, digits] = /^(crate|set):(\d+)$/.exec(src) ?? [];
    const id = Number(digits);
    let last = 0;
    const read = async () => {
      const mine = ++last;
      const source = !kind ? "gone" : await (kind === "set" ? setSource(id) : crateSource(id)).then(
        one => one ?? "gone", error => (errorStatus(error) === 404 ? "gone" : "failed"));
      if (mine === last) setFound({ src, source });
    };
    const onSet = (event: Event) => { if (kind === "set" && (event as CustomEvent<SetChangedDetail>).detail.setId === id) void read(); };
    void read();
    window.addEventListener(SET_CHANGED, onSet);
    return () => { last = 0; window.removeEventListener(SET_CHANGED, onSet); };
  }, [src, tries, !fixed]);
  // Today's design may change the crates before the next visit.
  useEffect(() => () => { crates = null; }, []);
  return fixed ?? (found?.src === src ? found.source : null);
}

/** `q`: a ready filter, which is the collection with a search that can be taken off word by word. */
export interface SourceRow { src: string; q?: string; name: string; more?: string; count: number | null }
export interface SourceGroup { head: string | null; rows: SourceRow[] }

/** As last counted, so that the numbers do not come and go with every opening. */
const counts = new Map<string, number>();

/** The entries of «Συλλογή ▾», read while it is `open`. */
export function useSourceGroups(open: boolean): SourceGroup[] {
  const [news, setNews] = useState(0);
  const [loads] = usePref("recentDeckLoads");
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    const told = () => { if (!request.signal.aborted) setNews(n => n + 1); };
    readCrates().then(told, () => {});
    // One after the other: the decks' audio and the list share the browser's six connections.
    void (async () => {
      for (const { id, read } of WORK) {
        if (request.signal.aborted || read.kind !== "query") return;
        await api.trackCount(read.q, undefined, request.signal).then(({ count }) => { counts.set(id, count); told(); }, () => {});
      }
    })();
    return () => request.abort();
  }, [open]);
  return useMemo(() => {
    const whole = blankList();
    const own = [...crates ?? []].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    const taken = new Set([...own, ...WORK].map(one => one.name));
    return [
      { head: null, rows: [{ src: "all", name: WHOLE.name, count: whole && (whole.total === undefined ? whole.rows.length : whole.total) }, { src: "recent", name: RECENT, count: loads.length }] },
      { head: "Θέλουν δουλειά", rows: WORK.map(({ id, name }) => ({ src: id, name, count: counts.get(id) ?? null })) },
      { head: "Crates", rows: own.map(({ id, name, count }) => ({ src: `crate:${id}`, name, count })) },
      { head: "Έτοιμα φίλτρα", rows: libraryPresets().filter(({ q, label }) => q && !taken.has(label)).map(({ q, label }) => ({ src: "all", q, name: label, count: null })) },
    ].filter(group => group.rows.length > 0);
  }, [news, loads, open]);
}
