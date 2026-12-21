import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { api } from "./api";
import { isProviderLink } from "./providers";
import { verifiedCount, verifiedList } from "./readWithTimeout";
import { useVerifiedRead } from "./useVerifiedRead";

/** «Πού το έχω» (`/where`): its answer from `GET /api/identity/places` (backend services/library_places.py) and the
 *  state it keeps in its address. Plan `.omc/plans/2026-12-21-slice-3d-where-i-have-it.md`. */

export const FILTERS = ["all", "service", "file", "both"] as const;
export type PlacesFilter = (typeof FILTERS)[number];
export const FILTER_LABELS: Record<PlacesFilter, string> = {
  all: "Όλα",
  service: "Μόνο σε υπηρεσία",
  file: "Μόνο αρχείο",
  both: "Αρχείο & υπηρεσία",
};

export type Place =
  | { mark: "check"; missing?: boolean; liked?: boolean; link?: string | null }
  | { mark: "maybe"; id: string; candidate: string }
  | null;
export type PlacesItem = { recording_id: string; entity_id: string; title: string | null; artist: string | null; places: Record<string, Place> };
export type Places = {
  places: string[]; filter: PlacesFilter; likes: boolean; q: string; offset: number; limit: number; total: number;
  counts: Record<PlacesFilter, number>; maybe: number; placeholders: number; outside: number; items: PlacesItem[];
};

export type WhereState = { q: string; filter: PlacesFilter; likes: boolean; offset: number };

/** The page's state from its address. A file on no service has no heart, so «Μόνο αρχείο» is off with «Μόνο Likes». */
export function readWhere(params: URLSearchParams): WhereState {
  const likes = params.get("likes") === "1";
  const asked = params.get("filter") as PlacesFilter;
  const filter = FILTERS.includes(asked) && !(likes && asked === "file") ? asked : "all";
  const offset = Number(params.get("offset"));
  return { q: params.get("q") ?? "", filter, likes, offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0 };
}

/** The address of a state, defaults left out. */
export function whereParams(state: WhereState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.filter !== "all") params.set("filter", state.filter);
  if (state.likes) params.set("likes", "1");
  if (state.offset) params.set("offset", String(state.offset));
  return params;
}

/** A change: anything but the page number returns to the first page; «Μόνο Likes» turned on leaves «Μόνο αρχείο». */
export function changeWhere(state: WhereState, change: Partial<WhereState>): WhereState {
  const next = { ...state, ...change };
  if (!("offset" in change)) next.offset = 0;
  if (next.likes && next.filter === "file") next.filter = "all";
  return next;
}

/** The request's query: the same keys as the address, so the read is keyed by what is shown. */
export const placesQuery = (state: WhereState) => whereParams(state).toString();

/** An answer whose counts can be trusted; anything else is a failed read, never zeros. */
export function verifiedPlaces(value: Places): Places {
  verifiedList(value?.items);
  for (const count of [value.total, value.maybe, value.placeholders, value.outside, ...FILTERS.map(f => value.counts?.[f])]) {
    verifiedCount({ count });
  }
  return value;
}

/** «N αναφορές χωρίς στοιχεία · M κομμάτια εκτός λιστών υπηρεσίας», a zero part left out, nothing at zero. */
export function plainLine(placeholders: number, outside: number, fmt: (n: number) => string): string {
  return [placeholders ? `${fmt(placeholders)} αναφορές χωρίς στοιχεία` : "", outside ? `${fmt(outside)} κομμάτια εκτός λιστών υπηρεσίας` : ""]
    .filter(Boolean).join(" · ");
}

/** The record a row opens, and the stored proposal a question mark opens (the service record with its file). */
export const detailHref = (entityId: string) => `/unified?${new URLSearchParams({ id: entityId })}`;
export const proposalHref = (place: { id: string; candidate: string }) =>
  `/unified?${new URLSearchParams({ id: place.id, candidate: place.candidate })}`;

/** A check opens the service only through a link the app trusts (https on one of the services' hosts). */
export const checkLink = (place: Place): string | null =>
  place?.mark === "check" && isProviderLink(place.link) ? place.link : null;

/** The page's scroll position by the router's location key, restored once when Back or Forward returns to it. */
export const scrolls = new Map<string, number>();

/**
 * The page's state and its read. The state lives in the address, written with `replace`, so typing and filters never
 * fill the Back history; the page reads whenever it is shown (a link confirmed on the detail shows as a check on the
 * way back); a failed or overtaken read gives no answer, never zeros (`useVerifiedRead`); the scroll position comes
 * back once, after the read, only on Back or Forward. The search field keeps its own words (`q`): the router writes the
 * address inside a transition, and a field fed from there would lose keys and its cursor. The address gives the field
 * its words only when it changed by Back, Forward or a link, never by the page's own `replace`.
 */
export function useWherePlaces() {
  const [params, setParams] = useSearchParams();
  const state = readWhere(params);
  const query = placesQuery(state);
  const location = useLocation();
  const navigation = useNavigationType();
  const returning = navigation === "POP";
  const [q, setQ] = useState(state.q);
  useEffect(() => {
    if (navigation !== "REPLACE") setQ(state.q);
  }, [navigation, state.q]);
  const scroller = useRef<{ scrollTop: number } | null>(null);
  const restore = useRef(returning ? scrolls.get(location.key) : undefined);
  const read = useCallback(async (signal: AbortSignal) => verifiedPlaces(await api.places(query, signal)), [query]);
  const { data, state: readState, reload } = useVerifiedRead(read, { key: query, delay: 180 });

  useEffect(() => {
    if (readState !== "ready" || restore.current === undefined || !scroller.current) return;
    scroller.current.scrollTop = restore.current;
    restore.current = undefined;
  }, [readState]);

  const go = (next: WhereState) => {
    setQ(next.q);
    setParams(whereParams(next), { replace: true });
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  return {
    state, q, data, readState, reload, scroller,
    onScroll: (top: number) => scrolls.set(location.key, top),
    change: (next: Partial<WhereState>) => go(changeWhere({ ...state, q }, next)),
    page: (offset: number) => go({ ...state, q, offset }),
  };
}
