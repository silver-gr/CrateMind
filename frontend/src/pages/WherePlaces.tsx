import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { PAGE, PAGE_SHELL, PANEL, Pager, fmt, serviceLabel } from "../components/collections/kit";
import { PageHeader } from "../components/ui/PageHeader";
import { ChoiceSwitch } from "../components/ui/ChoiceSwitch";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ReadFailure } from "../components/ui/ReadFailure";
import { SearchField } from "../components/ui/SearchField";
import { Switch } from "../components/ui/switch";
import { Tip } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { Check, HeartFilled, MapPin, QuestionMark } from "../lib/icons";
import {
  FILTERS, FILTER_LABELS, checkLink, detailHref, plainLine, proposalHref, useWherePlaces, type Place, type PlacesFilter,
  type PlacesItem,
} from "../lib/wherePlaces";

/*
 * «Πού το έχω» (/where; plan .omc/plans/2026-12-21-slice-3d-where-i-have-it.md): one row per track and one mark per
 * place, a check, a question mark or nothing. It only reads (GET /api/identity/places). Whole pixels
 * (.claude/rules/whole-pixels.md): fixed-width columns and segments, fixed-size marks, links that fill their box.
 */

/** Each segment's fixed width: its label fills the rest of it, its count a 40 px box at its end (up to «99.999»). Measured
 *  in WebKit, the labels are 22.5, 101.5, 69.4 and 104.5 px wide: with 8 px each side and a 4 px gap the four fit on one
 *  line in the 563 px a 701 px window leaves. */
const SEGMENT: Record<PlacesFilter, string> = { all: "w-[83px]", service: "w-[162px]", file: "w-[130px]", both: "w-[165px]" };
/** The places' columns: the track's name fills the rest. */
const COLUMNS: Record<number, string> = {
  3: "grid-cols-[minmax(0,1fr)_repeat(3,96px)]",
  4: "grid-cols-[minmax(0,1fr)_repeat(4,96px)]",
};
const placeLabel = (place: string) => (place === "local" ? "Αρχείο" : serviceLabel(place));
const MARK = "flex size-6 shrink-0 items-center justify-center rounded-md";

export function Mark({ place, label }: { place: Place; label: string }) {
  if (!place) return null;
  if (place.mark === "maybe") {
    return (
      <Tip text="Δες την πρόταση">
        <Link to={proposalHref(place)} aria-label={`${label}: δες την πρόταση`} data-mark="maybe"
          className={cn(MARK, "text-cm-amber hover:bg-cm-amber/14 focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none")}>
          <QuestionMark className="size-4" aria-hidden />
        </Link>
      </Tip>
    );
  }
  const link = checkLink(place);
  const heart = place.liked && (
    <HeartFilled className="size-3.5 shrink-0 text-cm-magenta" role="img" aria-label="Like" data-mark="liked" />
  );
  const check = link ? (
    <Tip text={`Άνοιγμα στο ${label}`}>
      <a href={link} target="_blank" rel="noreferrer" aria-label={`Άνοιγμα στο ${label}`} data-mark="link"
        className={cn(MARK, "text-cm-cyan hover:bg-cm-cyan/14 focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none")}>
        <Check className="size-4" aria-hidden />
      </a>
    </Tip>
  ) : place.missing ? (
    <Tip text="Αρχείο σημειωμένο ως απόν στον κατάλογο.">
      <span role="img" aria-label={`${label}: ναι, σημειωμένο ως απόν`} data-mark="missing" className={cn(MARK, "text-cm-muted")}>
        <Check className="size-4" aria-hidden />
      </span>
    </Tip>
  ) : (
    <span role="img" aria-label={`${label}: ναι`} data-mark="check" className={cn(MARK, "text-cm-text")}>
      <Check className="size-4" aria-hidden />
    </span>
  );
  return <span className="flex h-6 items-center gap-1">{check}{heart}</span>;
}

export function Row({ item, places }: { item: PlacesItem; places: string[] }) {
  return (
    // No height on the row itself: its hairline would take a pixel from a fixed height and centre the cells by half.
    <li role="row" data-where-row className={cn("grid", COLUMNS[places.length])}>
      <Link role="cell" to={detailHref(item.entity_id)} title={[item.artist, item.title].filter(Boolean).join(" – ")}
        className="block h-12 min-w-0 px-4 py-1.5 hover:bg-cm-hover focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none focus-visible:ring-inset">
        <span className="block h-5 truncate text-ui leading-5 font-medium text-cm-text">{item.artist}</span>
        <span className="block h-4 truncate text-xs leading-4 text-cm-muted">{item.title}</span>
      </Link>
      {places.map(place => (
        <span role="cell" key={place} className="flex h-12 items-center">
          <Mark place={item.places[place] ?? null} label={placeLabel(place)} />
        </span>
      ))}
    </li>
  );
}

export default function WherePlaces() {
  const { state, data, readState, reload, scroller, onScroll, change, page } = useWherePlaces();
  const loading = readState === "loading";
  const counts = data?.counts;
  const line = data ? plainLine(data.placeholders, data.outside, fmt) : "";
  const segment = (value: PlacesFilter): ReactNode => (
    <>
      <span className="min-w-0 flex-1 truncate text-left">{FILTER_LABELS[value]}</span>
      <span className="w-10 shrink-0 text-right tabular-nums text-cm-faint">{counts ? fmt(counts[value]) : ""}</span>
    </>
  );

  return (
    <div className={PAGE_SHELL}>
      {/* With no subtitle the shared header's 64 px left its 32 px icon and 28 px title on half pixels: 65 px puts both
          whole, and the title fills its row instead of being as wide as its text (whole-pixels.md). */}
      <PageHeader icon={MapPin} title="Πού το έχω" className="min-h-[65px] [&_h1]:flex-1" />
      <div ref={element => { scroller.current = element; }} className={PAGE} onScroll={e => onScroll(e.currentTarget.scrollTop)} data-where>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <SearchField aria-label="Αναζήτηση" placeholder="Αναζήτηση…" value={state.q}
            onChange={e => change({ q: e.target.value })} wrapperClassName="w-72" />
          <label className="flex h-9 w-36 cursor-pointer items-center gap-2 text-sm text-cm-muted" data-where-likes>
            <Switch size="sm" checked={state.likes} onCheckedChange={likes => change({ likes })} />
            <span className="min-w-0 flex-1">Μόνο Likes</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <ChoiceSwitch
            ariaLabel="Πού βρίσκεται"
            value={state.filter}
            onChange={filter => change({ filter })}
            options={FILTERS.map(value => ({
              value,
              label: FILTER_LABELS[value],
              disabled: value === "file" && state.likes,
              renderButton: props => (
                <button {...props} data-where-filter={value} className={cn(props.className, "flex items-center gap-1 px-2", SEGMENT[value])}>
                  {segment(value)}
                </button>
              ),
            }))}
          />
          <p className="min-w-0 flex-1 text-xs leading-7 text-cm-muted" data-where-maybe>
            {data && data.maybe > 0 ? `${fmt(data.maybe)} με ερωτηματικό` : ""}
          </p>
          {/* The range in a fixed box at the right: a text-sized one put «101–200» on a fraction. */}
          <div className="flex w-40 justify-end [&_span]:w-[88px] [&_span]:text-right" data-where-pager>
            {data && (
              <Pager offset={data.offset} limit={data.limit} total={data.total} disabled={loading} onChange={page} />
            )}
          </div>
        </div>
        {line && <p className="text-xs leading-4 text-cm-faint" data-where-line>{line}</p>}
        {readState === "failed" && !data ? (
          <ReadFailure message="Δεν ήταν δυνατή η ανάγνωση." onRetry={() => void reload()} />
        ) : !data ? (
          <LoadingLine label="Φόρτωση…" />
        ) : (
          <section aria-label="Πού το έχω" className={cn(PANEL, "overflow-hidden")}>
            <div role="table" aria-rowcount={data.total}>
              <div role="row" className={cn("grid border-b border-cm-border", COLUMNS[data.places.length])}>
                <span role="columnheader" aria-label="Κομμάτι" className="h-8" />
                {data.places.map(place => (
                  <span role="columnheader" key={place} className="flex h-8 items-center micro-caption text-cm-faint">{placeLabel(place)}</span>
                ))}
              </div>
              <ul role="rowgroup" className="divide-y divide-cm-border" aria-busy={loading}>
                {data.items.map(item => <Row key={item.recording_id} item={item} places={data.places} />)}
              </ul>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
