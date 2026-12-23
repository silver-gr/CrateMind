/**
 * The addresses of «Μία οθόνη»'s list: as today's design writes them, and as the list keeps them for itself (steps.ts). Pure:
 * no router and no store.
 */
import { GROUP_KEYS, type GroupKey } from "../lib/libraryGrouping";
import type { SortKey } from "../lib/trackSort";

/** `fit` is «Μετά το A»; the rest are today's. */
export type OneOrder = { key: SortKey | "fit"; dir: "asc" | "desc" };
/** `src`: "all" for the whole collection, else a name the list's own sources know («crate:4», «untagged»). */
export interface ListAddress { src: string; q: string; order: OneOrder | null; group: GroupKey }
/** What an address asks for once: the list takes it, then writes the plain address back (`changeStep`). */
export interface ListLink extends ListAddress { track: number | null; show: boolean; openRow: boolean; openSources: boolean }

/** The type makes the list whole: a new sort key in lib/trackSort.ts does not compile until it stands here too. */
const ORDERS: Record<OneOrder["key"], true> = {
  fit: true, title: true, status: true, energy: true, darkness: true, valence: true, melody: true, weirdness: true, role: true, bpm: true, key: true,
  loudness: true, quality: true, duration: true, genre: true, substyle: true, soundcloud_plays: true, soundcloud_likes: true, last: true, plays: true,
  added: true, modified: true, created: true,
};
const ORDER_KEYS = Object.keys(ORDERS) as OneOrder["key"][];

const LIST_PATHS = ["/", "/library", "/crates", "/tag"];
/** These open a part of today's Library that «Μία οθόνη» has elsewhere or not yet. */
const OTHER_PARTS = ["panel", "drawer", "view"];

/** Null: not a list, routes.ts answers. */
export function readListAddress(pathname: string, search: string): ListLink | null {
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  if (!LIST_PATHS.includes(pathname) || tab === "sets" || OTHER_PARTS.some(part => params.has(part))) return null;
  const sort = params.get("sort") ?? "";
  const key = ORDER_KEYS.find(known => known === sort.replace("-", ""));
  const track = Number(params.get("track"));
  const linked = Number.isInteger(track) && track > 0;
  return {
    src: pathname === "/tag" ? "untagged" : params.get("src") || "all",
    q: params.get("q") ?? "",
    order: key ? { key, dir: sort.startsWith("-") ? "desc" : "asc" } : null,
    group: GROUP_KEYS.find(known => known === params.get("group")) ?? "none",
    track: linked ? track : null,
    show: linked && params.has("show"),
    openRow: pathname === "/tag",
    openSources: pathname === "/crates" || tab === "crates",
  };
}

/** `/library?q=&src=&sort=&group=`, without what says nothing; `sort=-bpm` is the falling order. */
export function writeListAddress({ src, q, order, group }: ListAddress): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (src !== "all") params.set("src", src);
  if (order) params.set("sort", (order.dir === "desc" ? "-" : "") + order.key);
  if (group !== "none") params.set("group", group);
  const search = params.toString();
  return search ? `/library?${search}` : "/library";
}
