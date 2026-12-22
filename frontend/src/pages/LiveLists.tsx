import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { LINK, PAGE, PAGE_SHELL, PANEL, Pager, fmt } from "../components/collections/kit";
import { LiveServiceRow } from "../components/collections/LiveServiceRow";
import { Button } from "../components/ui/button";
import { ChoiceSwitch } from "../components/ui/ChoiceSwitch";
import { LoadingLine } from "../components/ui/LoadingLine";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadFailure } from "../components/ui/ReadFailure";
import { SearchField } from "../components/ui/SearchField";
import { Tip } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { Check, ChevronLeft, LiveSignal, Loader2, QuestionMark } from "../lib/icons";
import {
  COMPARING, DECISIONS, ESTIMATES, FILTERS, FILTER_LABELS, LIST_GONE, LIST_STATES, LIVE_SERVICES, NO_LIBRARY, allOf, dayText, leftOutLine, lengthText,
  likelyFile, listName, liveHref, liveParams, readLive, scrolls, useAnswer, useLiveItems, useLiveStatus, useLiveTable, whenText, whyMaybe, whySure,
  type LiveCompare, type LiveCounts, type LiveDecision, type LiveFilter, type LiveItem, type LiveList, type LiveService, type LiveServiceLists,
  type LiveStatusRead, type LiveView,
} from "../lib/liveLists";
import { isProviderLink } from "../lib/providers";
import { detailHref } from "../lib/wherePlaces";

/*
 * «Ζωντανές λίστες» (/live, desktop only; plan .omc/plans/2026-12-22-connections-pull-and-compare.md §2): a row per
 * service, the table of its lists with what he has of each, and one list with four filters. It looks and works like
 * «Πού το έχω» (pages/WherePlaces.tsx). Live data stays in this page's state. Whole pixels
 * (.claude/rules/whole-pixels.md): fixed-width columns, segments and buttons, texts and links that fill their box.
 */

/** A segment's fixed width, as on «Πού το έχω»: 8 px each side, the label, 4 px, and a 40 px box for its count. */
const SEGMENT: Record<LiveFilter, string> = { total: "w-[83px]", have: "w-[126px]", maybe: "w-[92px]", not_found: "w-[133px]" };
const COMPARED = ["have", "maybe", "not_found"] as const;
/** The table of lists; under 720 px of content a list's numbers are one line under its name. */
const LIST_COLUMNS = "grid grid-cols-[minmax(0,1fr)] @min-[720px]/live:grid-cols-[minmax(0,1fr)_repeat(4,96px)]";
/** One list: the track, its length, «Αρχείο». */
const ITEM_COLUMNS = "grid grid-cols-[minmax(0,1fr)_64px_96px]";
const MARK = "flex size-6 shrink-0 items-center justify-center rounded-md";
/** A number of the comparison: without one there is none, and never a zero. */
const count = (n: number | null) => (n === null ? "—" : fmt(n));

/** The page's scroll box: back where it was, once, on Back, Forward or the list's own back link (`scroll` in the state). */
function useKeptScroll(ready: boolean) {
  const { key, state } = useLocation();
  const returning = useNavigationType() === "POP";
  const box = useRef<HTMLDivElement>(null);
  const restore = useRef((returning ? scrolls.get(key) : undefined) ?? scrolls.get((state as { scroll?: string } | null)?.scroll ?? ""));
  useEffect(() => {
    if (!ready || restore.current === undefined || !box.current) return;
    box.current.scrollTop = restore.current;
    restore.current = undefined;
  }, [ready]);
  return { key, box, onScroll: () => { if (box.current) scrolls.set(key, box.current.scrollTop); } };
}

function Comparing({ className }: { className?: string }) {
  return (
    <p role="status" className={cn("flex h-7 items-center gap-2 text-xs leading-4 text-cm-muted", className)} data-live-comparing>
      <Loader2 aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />
      <span className="min-w-0 flex-1">{COMPARING}</span>
    </p>
  );
}
const isComparing = (compare: LiveCompare) => compare === "running" || compare === "other_library";

/* --- The table of lists --------------------------------------------------------------------------------------------- */

/** One line of the table: a list, or everything of a service. One without entries here has no numbers and opens nothing. */
export function ListRow({ to, name, counts, words = "", first = false, from }: {
  to: string | null; name: string; counts: LiveCounts; words?: string; first?: boolean; from?: string;
}) {
  const numbers: [string, string][] = [["Κομμάτια", fmt(counts.total)], ...COMPARED.map((key): [string, string] => [FILTER_LABELS[key], count(counts[key])])];
  const title = cn("block h-5 truncate text-ui leading-5", first ? "font-medium text-cm-text" : "text-cm-text");
  return (
    // No height on the row itself: its hairline would take a pixel from a fixed height and centre the cells by half.
    <li role="row" data-live-list className={cn("relative", LIST_COLUMNS, to && "hover:bg-cm-hover")}>
      <div role="cell" className="min-w-0 px-4 py-2.5">
        {to ? (
          // The link covers its whole row.
          <Link to={to} state={{ table: from }} title={name}
            className={cn(title, "after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-cm-cyan/60 focus-visible:after:ring-inset")}>
            {name}
          </Link>
        ) : <span className={title} title={name}>{name}</span>}
        <span className="block text-xs leading-4 text-cm-muted tabular-nums @min-[720px]/live:hidden">
          {words || numbers.map(([label, value]) => `${label}\u00a0${value}`).join(" · ")}
        </span>
      </div>
      {words ? (
        <span role="cell" className="col-span-4 hidden h-10 pr-4 text-right text-xs leading-10 text-cm-muted @min-[720px]/live:block">{words}</span>
      ) : numbers.map(([label, value]) => (
        <span role="cell" key={label} className="hidden h-10 pr-4 text-right text-ui leading-10 text-cm-text tabular-nums @min-[720px]/live:block">{value}</span>
      ))}
    </li>
  );
}

/** A list's row: `state` stands in the place of the numbers of a list that was not read or cannot be read. */
const listRow = (list: LiveList, from: string) => (
  <ListRow key={list.id} from={from} name={listName(list)} counts={list} words={LIST_STATES[list.state]}
    to={list.read_at ? liveHref({ list: list.id }) : null} />
);

function ServiceLists({ lists, from }: { lists: LiveServiceLists; from: string }) {
  return (
    <section aria-label={`Λίστες από το ${LIVE_SERVICES[lists.service]}`} className={cn(PANEL, "overflow-hidden")}>
      <div role="table">
        <div role="row" className="hidden border-b border-cm-border @min-[720px]/live:grid @min-[720px]/live:grid-cols-[minmax(0,1fr)_repeat(4,96px)]">
          <span role="columnheader" aria-label="Λίστα" className="h-8" />
          {["Κομμάτια", ...COMPARED.map(key => FILTER_LABELS[key])].map(label => (
            <span role="columnheader" key={label} className="block h-8 pr-4 text-right micro-caption leading-8! text-cm-faint">{label}</span>
          ))}
        </div>
        <ul role="rowgroup" className="divide-y divide-cm-border">
          <ListRow first from={from} name={allOf(lists.service)} counts={lists.all} to={liveHref({ service: lists.service })} />
          {lists.lists.map(list => listRow(list, from))}
        </ul>
      </div>
    </section>
  );
}

function AllLists({ live }: { live: LiveStatusRead }) {
  const { data, state, error, reload } = useLiveTable(live);
  const { key, box, onScroll } = useKeptScroll(data !== null);
  const { services, run, compare } = live.status!;
  const shown = data?.services.filter(service => service.lists.length > 0) ?? [];
  // The row of a pull says it already while it compares.
  const said = run?.service && run.phase === "compare";
  return (
    <div ref={box} className={PAGE} onScroll={onScroll} data-live>
      <ul aria-label="Υπηρεσίες" className={cn(PANEL, "divide-y divide-cm-border")}>
        {services.map(row => (
          <LiveServiceRow key={row.service} row={row} run={run} reload={live.reload}
            lists={data && (data.services.find(lists => lists.service === row.service)?.lists ?? [])} />
        ))}
      </ul>
      {compare === "no_library" && (
        <div className="space-y-1 text-ui leading-5 text-cm-muted" data-live-no-library>
          <p>{NO_LIBRARY}</p>
          <Link to="/collections" className={cn(LINK, "block w-40")}>Άνοιγμα των «Πηγών»</Link>
        </div>
      )}
      {state === "failed" && <ReadFailure message={error || "Δεν ήταν δυνατή η ανάγνωση."} stale={data !== null} onRetry={() => void reload()} />}
      {!data && state !== "failed" && <LoadingLine label="Φόρτωση…" />}
      {shown.length > 0 && (
        <div className="@container/live space-y-3" aria-busy={state === "loading"}>
          {isComparing(data!.compare) && !said && <Comparing />}
          {shown.map(lists => <ServiceLists key={lists.service} lists={lists} from={key} />)}
          <p className="text-xs leading-4 text-cm-faint" data-live-estimates>{ESTIMATES}</p>
        </div>
      )}
    </div>
  );
}

/* --- One list ------------------------------------------------------------------------------------------------------- */

/** The mark in «Αρχείο»: a ✓ opens the file's track in CrateMind and says why, a ? waits for his answer. */
function Mark({ item }: { item: LiveItem }) {
  if (item.group === "maybe") {
    return <span role="img" aria-label="Ίσως" data-mark="maybe" className={cn(MARK, "text-cm-amber")}><QuestionMark className="size-4" aria-hidden /></span>;
  }
  if (item.group !== "have" || !item.file) return null;
  return (
    <Tip text={whySure(item)}>
      <Link to={detailHref(item.file.entity_id)} aria-label="Άνοιγμα του κομματιού στο CrateMind" data-mark={item.file.missing ? "missing" : "have"}
        className={cn(MARK, "hover:bg-cm-cyan/14 focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none", item.file.missing ? "text-cm-muted" : "text-cm-cyan")}>
        <Check className="size-4" aria-hidden />
      </Link>
    </Tip>
  );
}

export function ItemRow({ item: read, service, refresh }: { item: LiveItem; service: LiveService; refresh: () => unknown }) {
  const { item, working, say } = useAnswer(read, refresh);
  const button = (decision: LiveDecision, look: "outline" | "ghost", width: string) => (
    <Button type="button" variant={look} size="xs" className={width} disabled={working} onClick={() => void say(decision)} data-live-answer={decision}>
      {DECISIONS[decision]}
    </Button>
  );
  const title = item.title || "Χωρίς τίτλο", by = item.by ?? "";
  // Spotify names the performer first; on YouTube the title comes first and the channel after it.
  const [first, second] = service === "spotify" ? [by, title] : [title, by];
  const names = (
    <>
      <span className={cn("block h-5 truncate text-ui leading-5 font-medium", item.group === "not_music" ? "text-cm-muted" : "text-cm-text")}>{first}</span>
      <span className="block h-4 truncate text-xs leading-4 text-cm-muted">{second}</span>
    </>
  );
  const box = "block h-12 min-w-0 px-4 py-1.5";
  return (
    <li role="row" data-live-item={item.group ?? ""} className={ITEM_COLUMNS}>
      <div role="cell" className="min-w-0">
        {isProviderLink(item.url) ? (
          <a href={item.url} target="_blank" rel="noreferrer" title={[first, second].filter(Boolean).join(" – ")}
            className={cn(box, "hover:bg-cm-hover focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none focus-visible:ring-inset")}>
            {names}
          </a>
        ) : <span className={box}>{names}</span>}
      </div>
      <span role="cell" className="block h-12 pr-4 text-right text-xs leading-[48px] text-cm-muted tabular-nums">{lengthText(item.duration_ms)}</span>
      <span role="cell" className="flex h-12 items-center">
        <Mark item={item} />
        {item.answered && button("clear", "ghost", "w-16 px-1 text-cm-muted")}
      </span>
      {item.group === "maybe" && item.file && (
        <div role="cell" className="col-span-full flex flex-col gap-2 px-4 pb-2 text-xs leading-4 @min-[720px]/live:flex-row @min-[720px]/live:items-center" data-live-maybe>
          <div className="min-w-0 @min-[720px]/live:flex-1">
            <p className="text-cm-muted">{likelyFile(item, service)}</p>
            <p className="text-cm-faint">{whyMaybe(item.why)}</p>
          </div>
          <div className="flex h-6 shrink-0 gap-2">
            {button("same", "outline", "w-24")}
            {button("different", "outline", "w-14")}
          </div>
        </div>
      )}
    </li>
  );
}

function ListHead({ list, service, table }: { list: Pick<LiveList, "name" | "url" | "state" | "read_at"> | null; service: LiveService | null; table?: string }) {
  const read = list?.read_at;
  const when = !list ? "" : !read ? LIST_STATES[list.state]
    : list.state === "unreadable" ? `Δεν είναι διαθέσιμη τώρα· φαίνεται όπως ήταν στις ${dayText(read)}.` : `Ενημερώθηκε ${whenText(read)}`;
  return (
    <div className="space-y-1" data-live-head>
      <Link to="/live" state={{ scroll: table }} className={cn(LINK, "flex h-6 w-52 items-center gap-1 text-xs")}>
        <ChevronLeft aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">Όλες οι ζωντανές λίστες</span>
      </Link>
      {service && (
        <>
          <h2 className="truncate text-base leading-6 font-semibold text-cm-text" title={list ? listName(list) : undefined}>{list ? listName(list) : allOf(service)}</h2>
          {list && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-4 text-cm-muted">
              {isProviderLink(list.url)
                ? <a href={list.url} target="_blank" rel="noreferrer" className={cn(LINK, "block w-28 shrink-0")}>Από το {LIVE_SERVICES[service]}</a>
                : <span className="block w-28 shrink-0">Από το {LIVE_SERVICES[service]}</span>}
              <p className="min-w-56 flex-1" data-live-when>{when}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function OneList({ view, live }: { view: LiveView; live: LiveStatusRead }) {
  const location = useLocation();
  const [, setParams] = useSearchParams();
  const { q, setQ, other, showOther, state, error, reload, gone, head, counts, items } = useLiveItems(view, live);
  const { box, onScroll } = useKeptScroll(items !== null);
  const table = (location.state as { table?: string } | null)?.table;
  const list = head?.list ?? null, service = view.service ?? list?.service ?? null;
  const top = () => { if (box.current) box.current.scrollTop = 0; };
  // The table's place in the history goes along, for the way back.
  const go = (next: Partial<LiveView>) => { setParams(liveParams({ ...view, ...next }), { replace: true, state: location.state }); top(); };
  const search = (words: string) => { setQ(words); if (view.offset) go({ offset: 0 }); else top(); };
  const segment = (value: LiveFilter): ReactNode => (
    <>
      <span className="min-w-0 flex-1 truncate text-left">{FILTER_LABELS[value]}</span>
      <span className="w-10 shrink-0 text-right text-cm-faint tabular-nums">{counts ? count(counts[value]) : ""}</span>
    </>
  );
  const out = counts ? leftOutLine(counts, fmt) : "";

  if (gone) {
    return (
      <div className={PAGE} data-live-gone>
        <div className="space-y-1 text-ui leading-5 text-cm-muted">
          <p>{LIST_GONE}</p>
          <Link to="/live" state={{ scroll: table }} className={cn(LINK, "block w-52")}>Όλες οι ζωντανές λίστες</Link>
        </div>
      </div>
    );
  }
  return (
    <div ref={box} className={PAGE} onScroll={onScroll} data-live>
      <ListHead list={list} service={service} table={table} />
      {(!list || list.read_at) && (
        <>
          <SearchField aria-label="Αναζήτηση" placeholder="Αναζήτηση…" value={q} onChange={event => search(event.target.value)} wrapperClassName="w-72" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <ChoiceSwitch
              ariaLabel="Αρχείο"
              value={view.filter}
              onChange={filter => go({ filter, offset: 0 })}
              // 28 px segments 4 px apart: rows of 32 px where they do not fit on one.
              className="gap-1"
              options={FILTERS.map(value => ({
                value,
                label: FILTER_LABELS[value],
                disabled: value !== "total" && counts !== null && counts[value] === null,
                renderButton: props => (
                  <button {...props} data-live-filter={value} className={cn(props.className, "flex items-center gap-1 px-2", SEGMENT[value])}>
                    {segment(value)}
                  </button>
                ),
              }))}
            />
            {head && isComparing(head.compare) && <Comparing className="min-w-56 flex-1" />}
            {/* The range in a fixed box at the right, as on «Πού το έχω»: a text-sized one put «101–200» on a fraction. */}
            <div className="ml-auto flex w-40 justify-end [&_span]:w-[88px] [&_span]:text-right" data-live-pager>
              {items && <Pager offset={items.offset} limit={items.limit} total={items.total} onChange={offset => go({ offset })} />}
            </div>
          </div>
          {state === "failed" && <ReadFailure message={error || "Δεν ήταν δυνατή η ανάγνωση."} stale={items !== null} onRetry={() => void reload()} />}
          {items && service ? (
            <div className="@container/live space-y-3">
              <section aria-label={list ? listName(list) : allOf(service)} className={cn(PANEL, "overflow-hidden")}>
                <div role="table" aria-rowcount={items.total}>
                  <div role="row" className={cn("border-b border-cm-border", ITEM_COLUMNS)}>
                    <span role="columnheader" aria-label="Κομμάτι" className="h-8" />
                    <span role="columnheader" aria-label="Διάρκεια" className="h-8" />
                    <span role="columnheader" className="block h-8 micro-caption leading-8! text-cm-faint">Αρχείο</span>
                  </div>
                  <ul role="rowgroup" className="divide-y divide-cm-border" aria-busy={state === "loading"}>
                    {items.items.map(item => <ItemRow key={item.entry ?? `item ${item.item}`} item={item} service={service} refresh={live.refresh} />)}
                  </ul>
                </div>
              </section>
              {out && (
                <div className="flex items-start gap-4 text-xs leading-4 text-cm-faint" data-live-left-out>
                  <p className="min-w-0 flex-1">{out}</p>
                  {/* The Likes that are no music stand among «Όλα», in the order of the list. */}
                  {counts!.not_music > 0 && !other && (
                    <Button type="button" variant="outline" size="xs" className="w-20" onClick={() => { showOther(); go({ filter: "total", offset: 0 }); }}>Εμφάνιση</Button>
                  )}
                </div>
              )}
            </div>
          ) : state !== "failed" && <LoadingLine label="Φόρτωση…" />}
        </>
      )}
    </div>
  );
}

export default function LiveLists() {
  const [params] = useSearchParams();
  const view = readLive(params);
  const live = useLiveStatus();
  return (
    <div className={PAGE_SHELL}>
      {/* 65 px and a title that fills its row: with no subtitle the shared header's 64 px put both on half pixels. */}
      <PageHeader icon={LiveSignal} title="Ζωντανές λίστες" className="min-h-[65px] [&_h1]:flex-1" />
      {!live.status ? (
        <div className={PAGE}>
          {live.state === "failed"
            ? <ReadFailure message={live.error || "Δεν ήταν δυνατή η ανάγνωση."} onRetry={() => void live.reload()} />
            : <LoadingLine label="Φόρτωση…" />}
        </div>
      ) : view.list !== null || view.service ? (
        <OneList key={view.list ?? view.service} view={view} live={live} />
      ) : <AllLists live={live} />}
    </div>
  );
}
