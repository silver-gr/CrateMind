import { memo, useId, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "../../lib/cn";
import { ChevronRight, Heart, Search } from "../../lib/icons";
import { UNDATED, byYear, dayMonth, findLists, fullDay, keepFolds, openFolds, useImportedLists, whenLabel, type ImportedLikes, type ImportedList } from "../../lib/importedLists";
import { fmt, serviceLabel } from "../collections/kit";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { ReadFailure } from "../ui/ReadFailure";
import { SearchField } from "../ui/SearchField";
import { SmartChip } from "../ui/SmartChip";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan/60";
/** A pointer click must not leave focus on the button: Space, J/K and the cue keys stay global. */
const blurAfterPointer = (event: MouseEvent<HTMLElement>) => { if (event.detail > 0) event.currentTarget.blur(); };

const OLDER = "older";

/** The Library's «Λίστες» tab: the Likes of each service by year and the imported playlists by the year they were made. A
 *  click shows the list in the table's place, beside the set. */
function LibraryLists({ active, current, when, onOpen }: {
  active: boolean;
  /** The list on show in the «Λίστες» view, and what its Likes are narrowed to. */
  current: string | null;
  when: string | null;
  onOpen(id: string, when?: string | null): void;
}) {
  const { data, state, reload } = useImportedLists(active);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(openFolds);
  const baseId = useId();
  const mine = data?.lists.filter(list => !list.older) ?? [];
  const services = [...new Set([...(data?.likes ?? []), ...(data?.lists ?? [])].map(item => item.service))];
  const service = picked !== null && services.includes(picked) ? picked : null;
  const searching = query.trim() !== "";
  const found = findLists(searching ? data?.lists ?? [] : mine, query, service);
  const older = searching ? [] : findLists(data?.lists.filter(list => list.older) ?? [], "", service);
  const years = byYear(found);
  const isOpen = (key: string) => (open === null ? key === `year:${years[0]?.year}` : open.has(key));
  const toggle = (key: string) => {
    const next = new Set(open ?? (years[0] ? [`year:${years[0].year}`] : []));
    if (!next.delete(key)) next.add(key);
    keepFolds(next);
    setOpen(next);
  };

  const row = (list: ImportedList, day: (value: string) => string) => (
    <li key={list.id}>
      <button type="button" data-list-row={list.id} aria-current={current === list.id || undefined} title={list.name ?? undefined}
        onClick={event => { blurAfterPointer(event); onOpen(list.id); }}
        className={cn("flex h-11 w-full cursor-pointer items-center gap-2 rounded-md pr-2 pl-2.5 text-left transition-colors duration-150",
          current === list.id ? "row-current" : "hover:bg-cm-contrast/5", FOCUS)}>
        <span className="min-w-0 flex-1">
          <span className="block h-5 truncate text-ui leading-5 font-medium text-cm-text">{list.name || "Χωρίς όνομα"}</span>
          <span className="block h-4 truncate text-2xs leading-4 text-cm-muted">
            {serviceLabel(list.service)}{list.day && ` · ${day(list.day)}`}
          </span>
        </span>
        <span className="w-16 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint" title={`${fmt(list.files)} από ${fmt(list.count)} με αρχείο`}>
          <span className={list.files > 0 ? "text-cm-cyan" : undefined}>{fmt(list.files)}</span>/{fmt(list.count)}
        </span>
      </button>
    </li>
  );
  const fold = (key: string, label: ReactNode, count: number, body: () => ReactNode) => (
    <section key={key}>
      <h3>
        <button type="button" aria-expanded={isOpen(key)} aria-controls={isOpen(key) ? `${baseId}-${key}` : undefined} data-list-fold={key}
          onClick={event => { blurAfterPointer(event); toggle(key); }}
          className={cn("flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 pl-1 text-left micro-label text-cm-muted hover:bg-cm-contrast/5 hover:text-cm-text", FOCUS)}>
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 motion-safe:transition-[rotate] motion-safe:duration-150", isOpen(key) && "rotate-90")} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="w-12 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{fmt(count)}</span>
        </button>
      </h3>
      {isOpen(key) && <ul id={`${baseId}-${key}`} className="mb-1">{body()}</ul>}
    </section>
  );
  const likes = (item: ImportedLikes) => {
    const key = `likes:${item.service}`;
    const perYear = new Map<string, number>();
    for (const [month, count] of item.months) perYear.set(month.slice(0, 4), (perYear.get(month.slice(0, 4)) ?? 0) + count);
    const years = [...perYear].reverse();
    if (item.undated > 0) years.push([UNDATED, item.undated]);
    const chosen = current === item.id;
    return (
      <div key={item.id}>
        <div className={cn("flex items-stretch rounded-md transition-colors duration-150", chosen && !when ? "row-current" : "hover:bg-cm-contrast/5")}>
          <button type="button" aria-expanded={isOpen(key)} aria-label={`Likes του ${serviceLabel(item.service)} ανά χρονιά`} data-list-fold={key}
            onClick={event => { blurAfterPointer(event); toggle(key); }}
            className={cn("grid h-9 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-cm-faint hover:text-cm-text", FOCUS)}>
            <ChevronRight aria-hidden className={cn("size-3.5 motion-safe:transition-[rotate] motion-safe:duration-150", isOpen(key) && "rotate-90")} />
          </button>
          <button type="button" data-list-row={item.id} aria-current={chosen && !when ? true : undefined}
            onClick={event => { blurAfterPointer(event); onOpen(item.id); }}
            className={cn("flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md pr-2 text-left", FOCUS)}>
            <span className="min-w-0 flex-1 truncate text-ui leading-5 font-medium text-cm-text">{serviceLabel(item.service)}</span>
            <span className="w-16 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{fmt(item.count)}</span>
          </button>
        </div>
        {isOpen(key) && (
          <ul className="mb-1 ml-3 border-l border-cm-contrast/10 pl-2">
            {years.map(([year, count]) => (
              <li key={year}>
                <button type="button" data-likes-year={year} aria-current={(chosen && when?.startsWith(year)) || undefined}
                  onClick={event => { blurAfterPointer(event); onOpen(item.id, year); }}
                  className={cn("flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-cm-text transition-colors duration-150",
                    chosen && when?.startsWith(year) ? "row-current" : "hover:bg-cm-contrast/5", FOCUS)}>
                  <span className="min-w-0 flex-1 tabular-nums">{whenLabel(year)}</span>
                  <span className="w-12 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{fmt(count)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const nothing = data !== null && data.lists.length === 0 && data.likes.length === 0;
  const shownLikes = searching ? [] : data?.likes.filter(item => service === null || item.service === service) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-library-lists>
      <div className="panel-head-edge shrink-0 space-y-2 border-b-0 px-3 pt-2.5 pb-2.5">
        <SearchField size="sm" type="search" value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && found[0]) { onOpen(found[0].id); event.currentTarget.blur(); }
            else if (event.key === "Escape") {
              if (query) event.stopPropagation();
              setQuery("");
              event.currentTarget.blur();
            }
          }}
          aria-label="Αναζήτηση λίστας" placeholder="Αναζήτηση λίστας…" className="text-xs md:text-xs" />
        {services.length > 1 && (
          <div role="group" aria-label="Υπηρεσία" className="flex flex-wrap gap-1.5">
            {[null, ...services].map(id => (
              <SmartChip key={id ?? "all"} tone="muted" active={service === id} onClick={() => setPicked(id)} className={cn("h-6 px-1 py-0 text-2xs", id === null ? "w-12" : "w-[84px]")}>
                {id === null ? "Όλες" : serviceLabel(id)}
              </SmartChip>
            ))}
          </div>
        )}
      </div>
      <div className="scroll-fade-y min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-contain px-2 pt-1 pb-[calc(0.75rem+var(--cm-dock-clearance,0px))]">
        {state === "failed" && <div className="px-1 py-2"><ReadFailure message="Οι λίστες δεν φορτώθηκαν." stale={data !== null} onRetry={() => void reload()} /></div>}
        {data === null ? state !== "failed" && <LoadingLine label="Φόρτωση λιστών…" className="px-2 py-3" /> : nothing ? (
          <EmptyState icon={Heart} title="Δεν υπάρχουν λίστες ακόμη" className="mx-1 mt-1 px-4 py-8">
            Φέρε τις λίστες και τα Likes σου από SoundCloud ή Spotify στις{" "}
            <Link to="/collections" className={cn("rounded-sm text-cm-cyan underline-offset-2 hover:underline", FOCUS)}>Πηγές</Link>.
          </EmptyState>
        ) : (
          <>
            {shownLikes.length > 0 && <>
              <h3 className="flex h-7 items-center px-2 micro-label text-cm-muted">Likes</h3>
              {shownLikes.map(likes)}
              {found.length > 0 && <h3 className="mt-2 flex h-7 items-center px-2 micro-label text-cm-muted">Λίστες</h3>}
            </>}
            {searching ? <ul>{found.map(list => row(list, fullDay))}</ul>
              : years.map(group => fold(`year:${group.year}`, group.year ?? "Χωρίς ημερομηνία", group.lists.length,
                () => group.lists.map(list => row(list, dayMonth))))}
            {older.length > 0 && <div className="mt-2 border-t border-cm-contrast/8 pt-1">
              {fold(OLDER, "Παλιότεροι λογαριασμοί", older.length, () => older.map(list => row(list, fullDay)))}
            </div>}
            {searching && found.length === 0 && <EmptyState icon={Search} title={`Καμία λίστα για «${query.trim()}»`} className="mx-1 mt-1 px-4 py-8 break-words" />}
          </>
        )}
      </div>
    </div>
  );
}

export default memo(LibraryLists);
