import { cn } from "../../lib/cn";
import { likesStrip, monthYear, type ImportedLikes } from "../../lib/importedLists";
import { fmt } from "../collections/kit";

/** The tallest bar, in px. Every bar is a whole number of pixels high and wide (whole-pixels.md). */
const TALL = 40;
const px = (count: number, most: number) => (count === 0 ? 0 : Math.max(2, Math.round(count / most * TALL)));

/** A service's Likes by month: a bar per month, its lit part the tracks that have a file. A bar or a year narrows the list to
 *  it, and pressed again brings all of it back. */
export function LikesStrip({ months, when, onWhen }: { months: ImportedLikes["months"]; when: string | null; onWhen(when: string | null): void }) {
  const { years, most } = likesStrip(months);
  return (
    <div role="group" aria-label="Likes ανά μήνα" className="flex flex-wrap gap-x-3 gap-y-2" data-likes-strip>
      {years.map(({ year, count, months: all }) => (
        <div key={year} className="w-24">
          <div className="flex h-10 border-b border-cm-contrast/12">
            {all.map(month => {
              const lit = when === null || month.key.startsWith(when);
              const tall = px(month.count, most), files = Math.min(tall, px(month.files, most));
              return (
                // Pointer targets: the keyboard has the year under them and the months' own heads in the list.
                <button key={month.key} type="button" tabIndex={-1} disabled={month.count === 0} data-likes-month={month.key}
                  aria-pressed={when === month.key} aria-label={`${monthYear(month.key)}: ${fmt(month.count)}`}
                  title={month.count === 0 ? undefined : `${monthYear(month.key)} · ${fmt(month.count)} Likes, ${fmt(month.files)} με αρχείο`}
                  onClick={event => { event.currentTarget.blur(); onWhen(when === month.key ? null : month.key); }}
                  className={cn("group/month flex h-10 w-2 cursor-pointer flex-col justify-end pr-px outline-none disabled:cursor-default", !lit && "opacity-35 hover:opacity-100")}>
                  <span aria-hidden className="block w-full rounded-t-[2px] bg-cm-cyan/30 group-hover/month:bg-cm-cyan/50" style={{ height: tall - files }} />
                  <span aria-hidden className="block w-full bg-cm-cyan/85 group-hover/month:bg-cm-cyan" style={{ height: files }} />
                </button>
              );
            })}
          </div>
          <button type="button" data-likes-year={year} aria-pressed={when === year} onClick={event => {
            if (event.detail > 0) event.currentTarget.blur();
            onWhen(when === year ? null : year);
          }}
            className={cn("flex h-6 w-24 cursor-pointer items-center gap-1 rounded-md text-left text-2xs tabular-nums outline-none hover:text-cm-text focus-visible:ring-2 focus-visible:ring-cm-cyan/60",
              when?.startsWith(year) ? "text-cm-cyan" : "text-cm-muted")}>
            <span className="min-w-0 flex-1 font-medium">{year}</span>
            <span className="w-12 pr-1 text-right font-mono text-cm-faint">{fmt(count)}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
