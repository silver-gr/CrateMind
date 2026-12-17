import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { ChevronDown, ChevronRight, Crosshair, ListNumbers, Pause, Play, SettingsIcon, Shuffle, SkipBack, SkipForward, Star, X } from "../../lib/icons";
import {
  ancestorsOf, indexPresetList, nextPresetFocus, presetFocusRemoved, presetRowKey, presetRows,
  presetSearchWords, printablePresetKey, samePresetCatalog, type PresetRow,
} from "../../lib/milkdropList";
import { usePref } from "../../lib/prefs";
import {
  announceMilkdropFolder, folderOrder, readMilkdropFavourites, useMilkdropFavourites,
  writeMilkdropFavourite, type MilkdropCatalog,
} from "../../lib/projectm";
import { MILKDROP_ORDER_LABEL } from "../../lib/visuals";
import { Button } from "../ui/button";
import { LoadingLine } from "../ui/LoadingLine";
import { SearchField } from "../ui/SearchField";

/** Match the MilkDrop controls in the bar. */
export const ICON_BUTTON = "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-cm-line/20 text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 [&_svg]:size-4";
export const TONE = {
  cyan: "border-cm-cyan/50 bg-cm-cyan/12 text-cm-cyan hover:bg-cm-cyan/20 hover:text-cm-cyan dark:border-cm-cyan/50",
  rose: "border-cm-rose/50 bg-cm-rose/12 text-cm-rose hover:bg-cm-rose/20 hover:text-cm-rose dark:border-cm-rose/50",
  amber: "border-cm-amber/50 bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber dark:border-cm-amber/50",
  violet: "border-cm-violet/50 bg-cm-violet/12 text-cm-violet hover:bg-cm-violet/20 hover:text-cm-violet dark:border-cm-violet/50",
  chartreuse: "border-cm-chartreuse/50 bg-cm-chartreuse/12 text-cm-chartreuse hover:bg-cm-chartreuse/20 hover:text-cm-chartreuse dark:border-cm-chartreuse/50",
} as const;

export function MilkdropPresetOrderButton() {
  const [order, setOrder] = usePref("visualsMilkdropOrder");
  return (
    <button type="button" aria-label={`Σειρά presets: ${MILKDROP_ORDER_LABEL[order]}`} title={MILKDROP_ORDER_LABEL[order]}
      className={cn(ICON_BUTTON, order === "random" ? TONE.violet : TONE.chartreuse)}
      onClick={() => setOrder(order === "random" ? "folder" : "random")}>
      {order === "random" ? <Shuffle aria-hidden /> : <ListNumbers aria-hidden />}
    </button>
  );
}

type PresetPlayback = { canStep: boolean; onStep(dir: 1 | -1): void };

export function MilkdropPresetPlaybackButtons({ canStep, onStep }: PresetPlayback) {
  const [auto, setAuto] = usePref("visualsMilkdropAuto");
  return (
    <>
      <button type="button" className={ICON_BUTTON} disabled={!canStep} title="Προηγούμενο preset" aria-label="Προηγούμενο preset"
        onClick={() => onStep(-1)}><SkipBack aria-hidden /></button>
      <button type="button" className={cn(ICON_BUTTON, auto && TONE.cyan)} aria-label="Αυτόματη αλλαγή" aria-pressed={auto}
        title={auto ? "Παύση αυτόματης αλλαγής" : "Έναρξη αυτόματης αλλαγής"} onClick={() => setAuto(!auto)}>
        {auto ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <button type="button" className={ICON_BUTTON} disabled={!canStep} title="Επόμενο preset" aria-label="Επόμενο preset"
        onClick={() => onStep(1)}><SkipForward aria-hidden /></button>
    </>
  );
}

export function MilkdropFavouritesOnlyButton({ eligible }: { eligible: boolean }) {
  const [favouritesOnly, setFavouritesOnly] = usePref("visualsMilkdropFavouritesOnly");
  return (
    <button type="button" className={cn(ICON_BUTTON, favouritesOnly && TONE.amber)} title="Μόνο αγαπημένα" aria-label="Μόνο αγαπημένα"
      aria-pressed={favouritesOnly} disabled={!favouritesOnly && !eligible} onClick={() => setFavouritesOnly(!favouritesOnly)}>
      <Star aria-hidden className={favouritesOnly ? "fill-current" : undefined} />
    </button>
  );
}

const ROW_HEIGHT = 28;
const INITIAL_RECT = { width: 400, height: ROW_HEIGHT * 12 };
const EMPTY: MilkdropCatalog = { names: [], categories: new Map() };
const count = (n: number) => n.toLocaleString("el-GR");
const CATEGORIES_HINT = "Οι κατηγορίες εμφανίζονται αν κατεβάσεις ξανά τα πακέτα στις Ρυθμίσεις· τα αρχεία που έχεις μένουν ως έχουν.";
const rowButton = "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded pl-1 pr-1.5 text-left hover:bg-cm-contrast/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan";

let lastCatalog: MilkdropCatalog | null = null;
let openGroups = new Set<string>();
let popupQuery = "";

type CatalogRead = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; catalog: MilkdropCatalog };
type ListProps = {
  current: string | null;
  starting?: string;
  onPick(name: string): void;
  onFavouriteSaved?: (names: string[]) => void;
  onSettings(): void;
  onClose?: () => void;
  backButton?: ReactNode;
  popup?: PresetPlayback & { where: string };
  className?: string;
  focusSearchOnOpen?: boolean;
  clearSearchRef?: RefObject<(() => boolean) | null>;
};

export function MilkdropPresetList(props: ListProps) {
  const [read, setRead] = useState<CatalogRead>({ state: "loading" });
  useEffect(() => {
    let active = true;
    void readMilkdropFavourites(() => api.milkdrop().then(overview => overview.favourites));
    api.milkdropPresets().then(catalog => {
      if (!active) return;
      if (!samePresetCatalog(lastCatalog, catalog)) {
        lastCatalog = catalog;
        announceMilkdropFolder();
      }
      setRead({ state: "ready", catalog: { ...catalog, names: folderOrder(catalog.names, catalog.categories) } });
    }, error => {
      if (active) setRead({ state: "error", message: error instanceof Error && error.message
        ? error.message : "Δεν ήταν δυνατή η φόρτωση των presets." });
    });
    return () => { active = false; };
  }, []);
  return <MilkdropPresetListView {...props} read={read} favourites={useMilkdropFavourites()} />;
}

export function MilkdropPresetListView({ read, favourites, current, starting, onPick, onFavouriteSaved, onSettings, onClose,
  backButton, popup, className, focusSearchOnOpen, clearSearchRef }: ListProps & { read: CatalogRead; favourites: ReadonlySet<string> }) {
  const [query, setQuery] = useState(() => popup ? popupQuery : "");
  const [groups, setGroups] = useState(openGroups);
  const [favouritesOnly] = usePref("visualsMilkdropFavouritesOnly");
  const [failed, setFailed] = useState(false);
  const filterActive = favouritesOnly || presetSearchWords(query).length > 0;
  const filter = useMemo(() => ({ query, favouritesOnly }), [query, favouritesOnly]);
  const [closed, setClosed] = useState<{ filter: typeof filter; keys: Set<string> } | null>(null);
  const closedGroups = closed?.filter === filter ? closed.keys : undefined;
  const [scrollTo, setScrollTo] = useState<{ key: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const initialReveal = useRef(false);
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const catalog = read.state === "ready" ? read.catalog : EMPTY;
  const index = useMemo(() => indexPresetList(catalog), [catalog]);
  const { rows, matched, eligibleFavourites } = useMemo(() => presetRows({
    ...catalog, index, favourites, favouritesOnly, query, current,
    isOpen: key => filterActive ? !closedGroups?.has(key) : groups.has(key),
  }), [catalog, index, favourites, favouritesOnly, query, current, filterActive, closedGroups, groups]);
  const virtualizer = useVirtualizer({
    count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_HEIGHT,
    getItemKey: at => rows[at].key, initialRect: INITIAL_RECT, overscan: 5,
  });
  const items = virtualizer.getVirtualItems();

  function changeQuery(value: string) {
    if (popup) popupQuery = value;
    setQuery(value);
  }
  useLayoutEffect(() => {
    if (focusSearchOnOpen) search.current?.focus({ preventScroll: true });
  }, [focusSearchOnOpen]);
  useLayoutEffect(() => {
    if (!clearSearchRef) return;
    clearSearchRef.current = () => {
      if (!query) return false;
      changeQuery("");
      return true;
    };
    return () => { clearSearchRef.current = null; };
  }, [clearSearchRef, query, popup]);

  function toggleGroup(key: string) {
    if (filterActive) {
      const next = new Set(closedGroups);
      if (!next.delete(key)) next.add(key);
      setClosed({ filter, keys: next });
      return;
    }
    const next = new Set(openGroups);
    if (!next.delete(key)) next.add(key);
    openGroups = next;
    setGroups(next);
  }

  function reveal(name: string) {
    const path = ancestorsOf(name, index);
    if (filterActive) {
      const next = new Set(closedGroups);
      for (const key of path) next.delete(key);
      setClosed({ filter, keys: next });
    } else {
      openGroups = new Set([...openGroups, ...path]);
      setGroups(openGroups);
    }
    setScrollTo({ key: presetRowKey(name) });
  }

  const here = current ?? (starting || null);
  useLayoutEffect(() => {
    if (initialReveal.current || read.state !== "ready" || !here) return;
    initialReveal.current = true;
    reveal(here);
  }, [read, here]);
  useLayoutEffect(() => {
    if (!scrollTo) return;
    const at = rows.findIndex(row => row.key === scrollTo.key);
    if (at >= 0) virtualizer.scrollToIndex(at, { align: "center" });
    setScrollTo(null);
  }, [scrollTo, rows, virtualizer]);
  useLayoutEffect(() => {
    if (presetFocusRemoved(rows, pendingFocus.current ?? focusedRow)) {
      pendingFocus.current = null;
      setFocusedRow(null);
      search.current?.focus({ preventScroll: true });
    }
    if (!pendingFocus.current) return;
    const at = items.find(item => rows[item.index].key === pendingFocus.current)?.index;
    if (at === undefined) return;
    pendingFocus.current = null;
    scroller.current?.querySelector<HTMLButtonElement>(`[data-milkdrop-row="${at}"] [data-milkdrop-row-action]`)?.focus({ preventScroll: true });
  }, [rows, items, focusedRow]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-milkdrop-row]");
    if (!row && target !== search.current) return;
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const key = row ? rows[Number(row.dataset.milkdropRow)]?.key ?? null : null;
      const next = nextPresetFocus(rows, key, event.key === "ArrowDown" ? 1 : -1);
      if (next === null) return;
      pendingFocus.current = rows[next].key;
      virtualizer.scrollToIndex(next);
      const button = scroller.current?.querySelector<HTMLButtonElement>(`[data-milkdrop-row="${next}"] [data-milkdrop-row-action]`);
      if (button) { pendingFocus.current = null; button.focus({ preventScroll: true }); }
    } else if (row && printablePresetKey(event.nativeEvent) && search.current) {
      event.preventDefault();
      const field = search.current;
      const start = field.selectionStart ?? query.length;
      const end = field.selectionEnd ?? start;
      field.focus({ preventScroll: true });
      field.setRangeText(event.key, start, end, "end");
      changeQuery(field.value);
    }
  }

  async function toggleFavourite(row: Extract<PresetRow, { kind: "preset" }>) {
    setFailed(false);
    if (!await writeMilkdropFavourite(row.name, !row.favourite, api.setMilkdropFavourite, onFavouriteSaved)) setFailed(true);
  }

  const currentRow = here ? index.get(here) : undefined;
  const canReveal = currentRow && (!favouritesOnly || favourites.has(currentRow.name))
    && presetSearchWords(query).every(word => currentRow.search.includes(word));
  const tabIndex = items.find(item => rows[item.index].key === focusedRow)?.index ?? items[0]?.index;
  const emptyFolder = read.state === "ready" && !catalog.names.length;
  const missingCategories = catalog.names.length > 0 && !catalog.categories.size;

  return (
    <div data-milkdrop-list className={cn("flex min-h-0 flex-col gap-2 text-cm-text", className)} onKeyDown={onKeyDown}
      onMouseDown={event => { if ((event.target as Element).closest("button")) event.preventDefault(); }}>
      <header className="flex shrink-0 items-center gap-2">
        {backButton}
        <div className="mr-auto min-w-0">
          <h2 className="text-sm font-semibold">Presets</h2>
          {read.state === "ready" && <p className="text-2xs tabular-nums text-cm-muted">
            {`${count(catalog.names.length)} · ${count(eligibleFavourites)} ${eligibleFavourites === 1 ? "αγαπημένο" : "αγαπημένα"}`}
          </p>}
        </div>
        <button type="button" className={ICON_BUTTON} title="Τρέχον" aria-label="Τρέχον" disabled={!canReveal}
          onClick={() => { if (here) reveal(here); }}><Crosshair aria-hidden /></button>
        {onClose && <button type="button" onClick={onClose} className={ICON_BUTTON} title="Κλείσιμο λίστας presets" aria-label="Κλείσιμο λίστας presets"><X aria-hidden /></button>}
      </header>
      {popup && <p className="shrink-0 text-xs text-cm-muted">{popup.where}</p>}
      {read.state === "loading" && <LoadingLine label="Φόρτωση presets…" />}
      {read.state === "error" && <p className="py-3 text-xs text-cm-muted">{read.message}</p>}
      {read.state === "ready" && (!matched && <p className="py-3 text-xs text-cm-muted">
        {emptyFolder ? "Δεν υπάρχουν presets ακόμη." : favouritesOnly && !eligibleFavourites ? "Κανένα αγαπημένο" : "Δεν βρέθηκαν presets."}
      </p>)}
      {(emptyFolder || missingCategories) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-cm-muted">
          {missingCategories && <p>{CATEGORIES_HINT}</p>}
          <Button type="button" size="xs" variant="outline" onClick={onSettings}><SettingsIcon aria-hidden />Ρυθμίσεις MilkDrop</Button>
        </div>
      )}
      {rows.length > 0 && (
        <div ref={scroller} role="tree" aria-label="Presets MilkDrop" className="h-84 min-h-0 overflow-auto overscroll-contain rounded-md border border-cm-border"
          onBlur={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
              setFocusedRow(null);
              pendingFocus.current = null;
            }
          }}>
          <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {items.map(item => {
              const row = rows[item.index];
              return (
                <div key={item.key} data-milkdrop-row={item.index} role="treeitem" aria-level={row.depth + 1}
                  aria-setsize={row.setSize} aria-posinset={row.posInSet} aria-expanded={row.kind === "group" ? row.open : undefined}
                  aria-current={row.kind === "preset" && row.current ? "true" : undefined}
                  onFocus={() => setFocusedRow(row.key)}
                  className={cn("absolute inset-x-0 top-0 flex items-center pr-1 text-xs",
                    row.kind === "preset" && row.current && "bg-cm-chartreuse/10")}
                  style={{ height: item.size, transform: `translateY(${item.start}px)`, paddingInlineStart: 4 + row.depth * 14 }}>
                  {row.kind === "group" ? (
                    <button type="button" tabIndex={item.index === tabIndex ? 0 : -1} data-milkdrop-row-action
                      onClick={() => toggleGroup(row.key)} className={cn(rowButton, "font-medium")}>
                      {row.open ? <ChevronDown aria-hidden className="size-4 shrink-0" /> : <ChevronRight aria-hidden className="size-4 shrink-0" />}
                      <span className="truncate">{row.label}</span>
                      <span className="ml-auto shrink-0 text-2xs tabular-nums text-cm-faint">{count(row.count)}</span>
                    </button>
                  ) : (
                    <>
                      <button type="button" tabIndex={item.index === tabIndex ? 0 : -1} data-milkdrop-row-action title={row.name}
                        aria-label={`${popup && !popup.canStep ? "Επιλογή" : "Αναπαραγωγή"} ${row.label}${row.name === starting ? " · Ξεκινά από εδώ" : ""}`}
                        onClick={() => onPick(row.name)} className={cn(rowButton, row.current && "text-cm-chartreuse")}>
                        <Play aria-hidden className={cn("size-4 shrink-0", row.current ? "fill-current" : "text-cm-faint")} />
                        <span className="truncate">{row.label}</span>
                        {row.name === starting && <span className="ml-auto shrink-0 text-2xs text-cm-muted">Ξεκινά από εδώ</span>}
                      </button>
                      <button type="button" tabIndex={item.index === tabIndex ? 0 : -1} aria-label={`Αγαπημένο · ${row.label}`}
                        title={row.favourite ? "Αφαίρεση από τα αγαπημένα" : "Προσθήκη στα αγαπημένα"}
                        aria-pressed={row.favourite} onClick={() => void toggleFavourite(row)}
                        className={cn(ICON_BUTTON, "size-6 border-transparent dark:border-transparent", row.favourite ? "text-cm-amber hover:text-cm-amber" : "text-cm-faint")}>
                        <Star aria-hidden className={row.favourite ? "fill-current" : undefined} />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <footer className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <SearchField ref={search} size="sm" wrapperClassName="flex-1" aria-label="Αναζήτηση presets" placeholder="Αναζήτηση presets"
            value={query} onChange={event => changeQuery(event.target.value)} />
          <MilkdropFavouritesOnlyButton eligible={eligibleFavourites > 0} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <MilkdropPresetOrderButton />
          {popup && <MilkdropPresetPlaybackButtons canStep={popup.canStep} onStep={popup.onStep} />}
          <p role="status" className="ml-auto text-2xs tabular-nums text-cm-muted">{read.state === "ready" ? `${count(matched)} ${matched === 1 ? "preset" : "presets"}` : ""}</p>
        </div>
        {failed && <p role="alert" className="text-xs text-cm-muted">Δεν αποθηκεύτηκε το αγαπημένο.</p>}
      </footer>
    </div>
  );
}
