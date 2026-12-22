import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Artwork } from "../components/ui/Artwork";
import { Button } from "../components/ui/button";
import { ChoiceSwitch } from "../components/ui/ChoiceSwitch";
import { ActionContextMenu } from "../components/ui/context-menu";
import { EmptyState } from "../components/ui/EmptyState";
import { KeyPill } from "../components/ui/KeyBadge";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ReadFailure } from "../components/ui/ReadFailure";
import { SearchField } from "../components/ui/SearchField";
import { fmt, serviceLabel } from "../components/collections/kit";
import { LikesStrip } from "../components/library/LikesStrip";
import { ViewHead } from "../components/library/ViewHead";
import { api } from "../lib/api";
import { bpmColor } from "../lib/bpmColor";
import type { KeyFormat } from "../lib/camelot";
import { cn } from "../lib/cn";
import { errorStatus } from "../lib/labels";
import { ExternalLink, Heart, Play, Plus, X } from "../lib/icons";
import { fullDay, listRows, useImportedLists, whenLabel, type FileFilter, type ImportedEntry, type ImportedListDetail } from "../lib/importedLists";
import { LIBRARY_LIST_CAP } from "../lib/libraryLimit";
import { beginBlankFetch, blankList, storeBlankList } from "../lib/libraryListCache";
import type { LibraryViewProps } from "../lib/libraryViews";
import { usePlayer } from "../lib/player";
import { usePref } from "../lib/prefs";
import { effectiveBpm } from "../lib/tempo";
import { endTrackDrag, startTrackDrag } from "../lib/trackDrag";
import { formatClock } from "../lib/trackStructure";
import type { Track } from "../lib/types";
import { useVerifiedRead } from "../lib/useVerifiedRead";

const FILTERS: { value: FileFilter; label: string; width: string }[] = [
  { value: "all", label: "Όλα", width: "w-[84px]" },
  { value: "file", label: "Με αρχείο", width: "w-[124px]" },
  { value: "none", label: "Χωρίς αρχείο", width: "w-[142px]" },
];
// Each a pixel more than its content, for the hairline: 44 px with the line inside centred every text on half a pixel.
const ROW = 45, HEAD = 37;
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan/60";

/** Every track of the library by id: the Library's own blank list, read once more only when the page opened on a search. */
function useLibraryTracks(rows: readonly Track[]): ReadonlyMap<number, Track> {
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (blankList()) return;
    let current = true;
    const ticket = beginBlankFetch();
    // At the cap the list may be cut: then it is no whole blank list, and only this view uses it.
    void api.listTracks("", LIBRARY_LIST_CAP).then(all => {
      if (all.length < LIBRARY_LIST_CAP) storeBlankList(all, ticket);
      if (current) setRead(n => n + 1);
    }, () => {});
    return () => { current = false; };
  }, []);
  // `rows` and `read` say when the cached list may be another one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Map((blankList()?.rows ?? rows).map(track => [track.id, track])), [rows, read]);
}

type RowActions = { select(id: number): void; play(track: Track): void; add?: (track: Track) => void };

const EntryRow = memo(function EntryRow({ entry, track, selected, keyFormat, actions }: {
  entry: ImportedEntry; track: Track | undefined; selected: boolean; keyFormat: KeyFormat; actions: RowActions;
}) {
  const has = entry.track_id !== null;
  const title = track ? track.title || track.file_name : entry.title || "Άγνωστο κομμάτι";
  const artist = (track ? track.artist : entry.artist) || "—";
  const bpm = track ? effectiveBpm(track) : null;
  const seconds = track?.duration ?? (entry.duration_ms ? entry.duration_ms / 1000 : null);
  const service = serviceLabel(entry.service);
  const name = (
    <span className="min-w-0 flex-1">
      <span className={cn("block h-5 truncate text-ui leading-5 font-medium", has ? "text-cm-text" : "text-cm-muted")}>{title}</span>
      <span className={cn("block h-4 truncate text-xs leading-4", has ? "text-cm-muted" : "text-cm-faint")}>{artist}</span>
    </span>
  );
  const facts = (
    <>
      <span className="hidden w-24 shrink-0 text-right text-xs tabular-nums text-cm-faint @min-[36rem]/view:block">{entry.day && fullDay(entry.day)}</span>
      <span className="w-9 shrink-0 text-right font-mono text-xs tabular-nums text-cm-muted" style={{ color: bpmColor(bpm) }}>{bpm?.toFixed(0)}</span>
      {/* A 21 px pill in a 24 px box: centred by itself it stood on half a pixel. */}
      <span className="flex h-6 w-14 shrink-0 items-start pt-px font-mono text-xs">{track && <KeyPill track={track} format={keyFormat} />}</span>
      <span className="hidden w-11 shrink-0 text-right font-mono text-xs tabular-nums text-cm-faint @min-[30rem]/view:block">{seconds ? formatClock(seconds) : ""}</span>
    </>
  );
  return (
    <div data-list-entry={entry.id} data-track-id={entry.track_id ?? undefined} draggable={track !== undefined && !track.missing}
      onDragStart={event => { if (track) startTrackDrag(event, track); }} onDragEnd={endTrackDrag}
      className={cn("group/entry flex h-full items-center gap-3 border-b border-cm-contrast/6 px-6", selected ? "row-current" : "hover:bg-cm-contrast/5")}>
      {track ? (
        <button type="button" data-playback-toggle aria-label={`Αναπαραγωγή: ${title}`} title="Αναπαραγωγή" disabled={track.missing}
          onClick={event => { if (event.detail > 0) event.currentTarget.blur(); actions.play(track); }}
          className={cn("relative size-8 shrink-0 cursor-pointer rounded-lg disabled:cursor-default", FOCUS)}>
          <Artwork seed={track.id} trackId={track.id} revision={track.modified_time} delayMs={150} className="h-full w-full" glyph={false} />
          <span aria-hidden className="absolute inset-0 grid place-items-center rounded-lg bg-black/55 text-white opacity-0 transition-opacity duration-150 group-hover/entry:opacity-100 in-focus-visible:opacity-100 in-disabled:hidden">
            <Play className="size-3.5 fill-current" />
          </span>
        </button>
      ) : entry.link ? (
        <a href={entry.link} target="_blank" rel="noreferrer" aria-label={`Άνοιγμα στο ${service}: ${title}`} title={`Άνοιγμα στο ${service}`} data-entry-link
          className={cn("grid size-8 shrink-0 place-items-center rounded-lg border border-cm-border text-cm-faint hover:border-cm-cyan/40 hover:text-cm-cyan", FOCUS)}>
          <ExternalLink aria-hidden className="size-4" />
        </a>
      ) : <span aria-hidden className="size-8 shrink-0 rounded-lg border border-dashed border-cm-border" />}
      {entry.track_id !== null ? (
        <button type="button" aria-current={selected || undefined} title={`${artist} – ${title}`} onDoubleClick={() => { if (track && !track.missing) actions.play(track); }}
          onClick={event => { if (event.detail > 0) event.currentTarget.blur(); actions.select(entry.track_id!); }}
          onKeyUp={event => { if (event.key === " ") event.preventDefault(); }}
          className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-left", FOCUS)}>
          {name}
          {track?.missing && <span className="shrink-0 text-2xs text-cm-amber">λείπει</span>}
          {facts}
        </button>
      ) : <span title={`${artist} – ${title}`} className="flex h-full min-w-0 flex-1 items-center gap-3">{name}{facts}</span>}
      <span className="size-7 shrink-0">
        {track && !track.missing && actions.add && (
          <button type="button" aria-label={`Προσθήκη στο set: ${title}`} title="Προσθήκη στο ενεργό set" data-entry-add
            onClick={event => { if (event.detail > 0) event.currentTarget.blur(); actions.add!(track); }}
            className={cn("grid size-7 cursor-pointer place-items-center rounded-md text-cm-faint hover:bg-cm-cyan/14 hover:text-cm-cyan", FOCUS)}>
            <Plus aria-hidden className="size-4" />
          </button>
        )}
      </span>
    </div>
  );
});

function ListTracks({ detail, when, onWhen, rows: libraryRows, onOpenTrack, selectedId, trackMenu, onAddToSet }: {
  detail: ImportedListDetail; when: string | null; onWhen(when: string | null): void;
} & Pick<LibraryViewProps, "rows" | "onOpenTrack" | "selectedId" | "trackMenu" | "onAddToSet">) {
  const { playRouted } = usePlayer();
  const [keyFormat] = usePref("keyFormat");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FileFilter>("all");
  const search = useDeferredValue(query);
  const tracks = useLibraryTracks(libraryRows);
  const { rows, counts } = useMemo(() => listRows(detail, { when, query: search, filter }), [detail, when, search, filter]);
  const months = useMemo(() => {
    const found = new Map<string, [string, number, number]>();
    if (detail.kind === "likes") for (const entry of [...detail.entries].reverse()) {
      if (entry.day === null) continue;
      const key = entry.day.slice(0, 7), month = found.get(key) ?? [key, 0, 0];
      month[1] += 1;
      if (entry.track_id !== null) month[2] += 1;
      found.set(key, month);
    }
    return [...found.values()];
  }, [detail]);
  // The rows keep one actions object, so a render of the Library behind the view draws none of them again.
  const latest = useRef({ playRouted, onOpenTrack, onAddToSet });
  latest.current = { playRouted, onOpenTrack, onAddToSet };
  const canAdd = onAddToSet !== undefined;
  const actions = useMemo<RowActions>(() => ({
    select: id => latest.current.onOpenTrack(id),
    play: track => latest.current.playRouted(track),
    add: canAdd ? track => latest.current.onAddToSet?.(track) : undefined,
  }), [canAdd]);

  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length, getScrollElement: () => scroller.current, overscan: 10,
    estimateSize: index => ("head" in rows[index] ? HEAD : ROW),
    getItemKey: index => { const row = rows[index]; return "head" in row ? row.head : row.at; },
  });
  useEffect(() => { virtualizer.measure(); }, [rows, virtualizer]);
  // Another month, filter or search starts at its first row.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [detail.id, when, filter, search]);

  const pick = (element: HTMLElement) => tracks.get(Number(element.dataset.trackId));
  return (
    <>
      <div className="shrink-0 space-y-3 px-6 pb-3">
        {months.length > 1 && <LikesStrip months={months} when={when} onWhen={onWhen} />}
        <div className="flex flex-wrap items-center gap-2">
          <ChoiceSwitch ariaLabel="Αρχείο" value={filter} onChange={setFilter} options={FILTERS.map(({ value, label, width }) => ({
            value, label,
            renderButton: props => (
              <button {...props} data-list-filter={value} className={cn(props.className, "flex items-center gap-1 px-2", width)}>
                <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                <span className="w-10 shrink-0 text-right tabular-nums text-cm-faint">{fmt(counts[value])}</span>
              </button>
            ),
          }))} />
          <SearchField size="sm" type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Αναζήτηση στη λίστα"
            onKeyDown={event => { if (event.key === "Escape") { if (query) event.stopPropagation(); setQuery(""); event.currentTarget.blur(); } }}
            placeholder="Αναζήτηση στη λίστα…" className="text-xs md:text-xs" wrapperClassName="w-52" />
          {when !== null && (
            <Button type="button" variant="ghost" size="sm" data-list-when aria-label={`${whenLabel(when)}: καθαρισμός`} onClick={() => onWhen(null)} className="w-44 text-cm-cyan">
              <span className="min-w-0 flex-1 truncate text-left">{whenLabel(when)}</span><X aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <ActionContextMenu menu={trackMenu} rowSelector="[data-track-id]" pick={pick}>
        <div ref={scroller} data-list-tracks className="scroll-fade-y cm-no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-cm-border pb-[calc(4rem+var(--cm-dock-clearance,0px))]">
          {rows.length === 0 ? <p className="px-6 py-5 text-xs leading-5 text-cm-muted">Κανένα κομμάτι.</p> : (
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map(item => {
                const row = rows[item.index];
                return (
                  <div key={item.key} className="absolute top-0 left-0 w-full" style={{ height: item.size, transform: `translateY(${item.start}px)` }}>
                    {"head" in row ? (
                      <h2 data-month-head={row.head} className="flex h-full items-center gap-2 border-b border-cm-contrast/6 bg-cm-contrast/[0.025] px-6 micro-label text-cm-text">
                        <span className="min-w-0 flex-1 truncate">{whenLabel(row.head)}</span>
                        <span className="w-12 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{fmt(row.count)}</span>
                      </h2>
                    ) : <EntryRow entry={row.entry} track={row.entry.track_id === null ? undefined : tracks.get(row.entry.track_id)}
                      selected={row.entry.track_id !== null && row.entry.track_id === selectedId} keyFormat={keyFormat} actions={actions} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ActionContextMenu>
    </>
  );
}

const ShowLists = ({ onClick }: { onClick(): void }) => (
  <Button type="button" variant="outline" size="sm" data-show-lists onClick={onClick} className="w-24">Λίστες</Button>
);

/** No list picked yet: every service's Likes by month, and where the playlists are. */
function Landing({ onList, onShowLists }: { onList(id: string, when?: string | null): void; onShowLists?: () => void }) {
  const { data, state, reload } = useImportedLists(true);
  return (
    <>
      <ViewHead className="[&_h1]:flex-1" title="Λίστες και Likes" subtitle="Όσα έφερες από SoundCloud, Spotify και YouTube. Διάλεξε μήνα εδώ, ή λίστα από την καρτέλα «Λίστες» αριστερά."
        actions={onShowLists && <ShowLists onClick={onShowLists} />} />
      <div className="cm-no-scrollbar min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6">
        {data === null ? state === "failed" ? <ReadFailure message="Οι λίστες δεν φορτώθηκαν." onRetry={() => void reload()} /> : <LoadingLine label="Φόρτωση λιστών…" />
          : data.likes.length === 0 ? <EmptyState icon={Heart} title="Δεν υπάρχουν Likes ακόμη">Τα φέρνεις από τις «Πηγές», με «Εισαγωγή αρχείου…».</EmptyState>
          : data.likes.map(likes => (
            <section key={likes.id} aria-label={`Likes του ${serviceLabel(likes.service)}`} className="space-y-3">
              <button type="button" onClick={() => onList(likes.id)} className={cn("flex h-7 w-80 cursor-pointer items-center gap-2 rounded-md text-left text-ui font-semibold text-cm-text hover:text-cm-cyan", FOCUS)}>
                <span className="w-36 shrink-0">Likes του {serviceLabel(likes.service)}</span>
                <span className="min-w-0 flex-1 text-xs font-normal tabular-nums text-cm-muted">{fmt(likes.count)} · {fmt(likes.files)} με αρχείο</span>
              </button>
              <LikesStrip months={likes.months} when={null} onWhen={when => onList(likes.id, when)} />
            </section>
          ))}
      </div>
    </>
  );
}

/** «Λίστες και Likes», a view in the table's place (`/library?view=lists&list=<id>`), so the set stays open beside it: every
 *  track of a playlist or of a service's Likes. One with a file plays, drags and has the track menu; the others open on the
 *  service. Reads only. */
export default function ImportedLists({ rows, list = null, when = null, onList = () => {}, onShowLists, onOpenTrack, selectedId, trackMenu, onAddToSet }: LibraryViewProps) {
  const read = useCallback(async (signal: AbortSignal) => {
    try { return await api.importedList(list!, signal); }
    catch (error) { if (errorStatus(error) === 404) return "gone" as const; throw error; }
  }, [list]);
  const { data, state, reload } = useVerifiedRead(read, { key: list ?? "", enabled: list !== null });
  if (list === null) return <Landing onList={onList} onShowLists={onShowLists} />;
  if (data === "gone") {
    return <div className="p-6"><EmptyState icon={Heart} title="Αυτή η λίστα δεν υπάρχει πια"
      action={<Button type="button" variant="outline" size="sm" onClick={() => onList(null)}>Όλες οι λίστες</Button>} /></div>;
  }
  if (data === null) {
    return <div className="px-6 py-5">{state === "failed"
      ? <ReadFailure message="Η λίστα δεν φορτώθηκε." onRetry={() => void reload()} /> : <LoadingLine label="Φόρτωση λίστας…" />}</div>;
  }
  const service = serviceLabel(data.service);
  return (
    <>
      <ViewHead className="[&_h1]:flex-1" title={data.kind === "likes" ? `Likes του ${service}` : data.name || "Χωρίς όνομα"} subtitle={[
        data.kind === "list" && service, data.day && `${data.made ? "φτιάχτηκε" : "πρώτη προσθήκη"} ${fullDay(data.day)}`,
        `${fmt(data.count)} κομμάτια, ${fmt(data.files)} με αρχείο`].filter(Boolean).join(" · ")}
        actions={(onShowLists || data.link) && <>
          {onShowLists && <ShowLists onClick={onShowLists} />}
          {data.link && (
            <Button asChild variant="outline" size="sm" className="w-[206px] justify-start">
              <a href={data.link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />Άνοιγμα στο {service}</a>
            </Button>
          )}
        </>} />
      <ListTracks key={data.id} detail={data} when={when} onWhen={next => onList(list, next)} rows={rows} onOpenTrack={onOpenTrack} selectedId={selectedId} trackMenu={trackMenu} onAddToSet={onAddToSet} />
    </>
  );
}
