import { useEffect, useState, type ReactNode } from "react";
import { ViewHead } from "../components/library/ViewHead";
import { GlassPanel } from "../components/ui/GlassPanel";
import { MetricCard } from "../components/ui/MetricCard";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ChoiceSwitch } from "../components/ui/ChoiceSwitch";
import { SubstylePill } from "../components/ui/SubstylePill";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import {
  KEY_STEPS, MOST_PLAYED, NEVER_PLAYED_APPROVED, PERIODS, artistQuery, curveRange, curveRuns, hoursText, jumpLabel,
  minuteLabel, minuteTicks, monthLabel, positionShares, ratedPlays, share, substyleQuery, trackText,
  type DjStats as Stats, type DjStatsCurvePoint, type DjStatsPeriod, type DjStatsTrack,
} from "../lib/djStats";
import { ArrowRight, ChartLine, Clock, HistoryIcon, ListMusic, Repeat } from "../lib/icons";
import { playsLabel, tracksLabel } from "../lib/playHistory";
import { formatSetDuration } from "../lib/setDuration";
import { BANDS } from "../lib/tasteProfile";
import type { LibraryViewProps } from "../lib/libraryViews";

/** The DJ profile's five energy bands, low to high, in the Energy maps' tones; no rating stays the empty track colour. */
const BAND_COLOR = ["var(--cm-track)", "var(--color-cm-blue)", "var(--color-cm-cyan)", "var(--color-cm-chartreuse)",
  "var(--color-cm-amber)", "var(--color-cm-rose)"];
const STEP_COLOR: Record<string, string> = {
  same: "var(--color-cm-chartreuse)", adjacent: "var(--color-cm-cyan)", relative: "var(--color-cm-violet)",
  other: "var(--color-cm-amber)", unknown: "var(--cm-track)",
};

/** «Στατιστικά DJ»: what the plays recorded on the decks say about the DJ's own playing. It ignores the Library's search:
 *  every number is the whole history, and a click on a name or a list runs a search in the table. */
export default function DjStats({ onQuery, onOpenTrack }: LibraryViewProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<DjStatsPeriod>("30");
  const [listCounts, setListCounts] = useState<{ never: number | null; most: number | null }>({ never: null, most: null });

  useEffect(() => {
    let live = true;
    api.djStats().then(answer => { if (live) setStats(answer); }).catch(() => { if (live) setFailed(true); });
    const count = (q: string) => api.trackCount(q).then(r => r.count).catch(() => null);
    void Promise.all([count(NEVER_PLAYED_APPROVED), count(MOST_PLAYED)]).then(([never, most]) => {
      if (live) setListCounts({ never, most });
    });
    return () => { live = false; };
  }, []);

  const subtitle = stats
    ? `Από ό,τι ακούστηκε στα decks: ${playsLabel(stats.totals.plays, false)} σε ${stats.totals.sessions} sessions (νέο session μετά από 30′ σιωπής· μια παύση δεν μετρά).`
      + (stats.totals.without_deck ? ` ${stats.totals.without_deck} εγγραφές χωρίς deck (π.χ. set σημειωμένο ως παιγμένο) δεν μετρούν εδώ.` : "")
    : "Από ό,τι ακούστηκε στα decks.";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead className="mx-auto w-full max-w-7xl" title="Στατιστικά DJ" subtitle={subtitle} />
      <div aria-busy={!stats && !failed ? true : undefined} className="scroll-fade-y min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div data-dj-stats className="mx-auto w-full max-w-7xl space-y-6 px-6 pt-3 pb-24">
          {failed ? (
            <EmptyState icon={ChartLine} title="Τα στατιστικά δεν φορτώθηκαν">Δοκίμασε ξανά σε λίγο.</EmptyState>
          ) : !stats ? (
            <LoadingLine label="Μέτρηση ιστορικού…" className="py-8" />
          ) : stats.totals.plays === 0 ? (
            <EmptyState icon={HistoryIcon} title="Δεν υπάρχει ιστορικό ακόμη">
              Ένα κομμάτι γράφεται στο ιστορικό όταν ακουστεί 30 δευτερόλεπτα σε deck. Παίξε ένα set και τα στατιστικά θα γεμίσουν.
            </EmptyState>
          ) : (
            <StatsBody stats={stats} period={period} onPeriod={setPeriod} listCounts={listCounts} onQuery={onQuery} onOpenTrack={onOpenTrack} />
          )}
        </div>
      </div>
    </div>
  );
}

export function StatsBody({ stats, period, onPeriod, listCounts, onQuery, onOpenTrack }: {
  stats: Stats;
  period: DjStatsPeriod;
  onPeriod: (period: DjStatsPeriod) => void;
  listCounts: { never: number | null; most: number | null };
  onQuery: (q: string) => void;
  onOpenTrack: (id: number) => void;
}) {
  const { totals } = stats;
  const top = stats.top[period];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 @2xl/view:grid-cols-4">
        <MetricCard value={hoursText(totals.hours)} label="Ώρες στα decks" icon={Clock} tone="cyan" animate={false} />
        <MetricCard value={totals.sessions} label="Sessions" icon={HistoryIcon} tone="violet" countId="dj-stats-sessions" />
        <MetricCard value={totals.plays} label="Αναπαραγωγές" icon={ListMusic} tone="chartreuse" countId="dj-stats-plays"
          hint={tracksLabel(totals.tracks)} />
        <MetricCard value={totals.median_minutes != null ? formatSetDuration(totals.median_minutes * 60) : "—"} label="Τυπικό session"
          icon={Repeat} tone="amber" animate={false}
          hint={totals.longest_minutes != null ? `το μεγαλύτερο ${formatSetDuration(totals.longest_minutes * 60)}` : undefined} />
      </div>

      <div className="grid gap-6 @4xl/view:grid-cols-2">
        <GlassPanel className="p-5">
          <SectionHeader>Ώρες ανά μήνα</SectionHeader>
          <Columns height={140} label="Ώρες στα decks ανά μήνα" barClass="max-w-12"
            data={stats.months.map(m => ({
              key: m.month, label: monthLabel(m.month), value: m.hours, color: "var(--color-cm-cyan)",
              title: `${monthLabel(m.month)}: ${hoursText(m.hours)} ώρες, ${m.sessions} sessions, ${playsLabel(m.plays, false)}`,
              show: true, valueText: hoursText(m.hours),
            }))} />
        </GlassPanel>
        <GlassPanel className="p-5">
          <SectionHeader>BPM μέσα στο session</SectionHeader>
          <BpmCurve points={stats.bpm_curve} />
        </GlassPanel>
      </div>

      <GlassPanel className="p-5">
        <SectionHeader right={<ChoiceSwitch value={period} options={PERIODS} onChange={onPeriod} ariaLabel="Περίοδος" size="xs" />}>
          Τα πιο παιγμένα
        </SectionHeader>
        {top.plays === 0 ? (
          <p className="text-xs text-cm-muted">Καμία αναπαραγωγή σε αυτή την περίοδο.</p>
        ) : (
          <div className="grid gap-6 @3xl/view:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
            <TopList caption="Tracks" rows={top.tracks.map(t => ({
              key: String(t.id), text: trackText(t), count: t.plays, onClick: () => onOpenTrack(t.id), action: "Άνοιγμα στο inspector",
            }))} />
            <TopList caption="Καλλιτέχνες" rows={top.artists.map(a => {
              const q = artistQuery(a.artist);
              return { key: a.artist, text: a.artist, count: a.plays, onClick: q ? () => onQuery(q) : undefined, action: "Αναζήτηση στα Αρχεία" };
            })} />
            <TopList caption="Υποείδη" rows={top.substyles.map(s => ({
              key: s.substyle ?? "", count: s.plays,
              text: s.substyle ? <SubstylePill value={s.substyle} /> : <span className="text-cm-faint">Χωρίς υποείδος</span>,
              onClick: s.substyle ? () => onQuery(substyleQuery(s.substyle!)) : undefined, action: "Αναζήτηση στα Αρχεία",
            }))} />
          </div>
        )}
      </GlassPanel>

      <div className="grid gap-6 @4xl/view:grid-cols-2">
        <GlassPanel className="p-5">
          <SectionHeader>Αλλαγές key</SectionHeader>
          <KeySteps steps={stats.key_steps} />
        </GlassPanel>
        <GlassPanel className="p-5">
          <SectionHeader>Άλματα BPM</SectionHeader>
          <Jumps jumps={stats.bpm_jumps} />
        </GlassPanel>
      </div>

      <div className="grid gap-6 @4xl/view:grid-cols-2">
        <GlassPanel className="p-5">
          <SectionHeader>Ενέργεια μέσα στο session</SectionHeader>
          <EnergyPosition bins={stats.energy_by_position} />
        </GlassPanel>
        <GlassPanel className="p-5">
          <SectionHeader>Ζευγάρια που παίζεις συχνά</SectionHeader>
          <Pairs pairs={stats.pairs} onOpenTrack={onOpenTrack} />
        </GlassPanel>
      </div>

      <GlassPanel className="p-5">
        <SectionHeader>Λίστες</SectionHeader>
        <div className="grid gap-3 @2xl/view:grid-cols-2">
          <ListButton title="Εγκεκριμένα που δεν έπαιξες ποτέ" query={NEVER_PLAYED_APPROVED} count={listCounts.never} onQuery={onQuery}
            text="Εγκεκριμένα και Banger κομμάτια που δεν έχουν παιχτεί ποτέ." />
          <ListButton title="Πολυπαιγμένα" query={MOST_PLAYED} count={listCounts.most} onQuery={onQuery}
            text="Τα κομμάτια με 5 αναπαραγωγές ή περισσότερες, τα πιο παιγμένα πρώτα. Μετρά κάθε καταγεγραμμένη αναπαραγωγή, και τα sets σημειωμένα ως παιγμένα." />
        </div>
      </GlassPanel>
    </>
  );
}

type Column = { key: string; label: string; value: number; color: string; title: string; show: boolean; valueText?: string };

/** Vertical bars with their value over each on hover and the labels the caller chose to show. */
function Columns({ data, height, label, barClass }: { data: Column[]; height: number; label: string; barClass?: string }) {
  const hi = Math.max(0, ...data.map(d => d.value));
  return (
    <div role="img" aria-label={label} className="flex items-end gap-1" style={{ height }}>
      {data.map(d => (
        <div key={d.key} title={d.title} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="font-mono text-2xs tabular-nums text-cm-faint opacity-0 transition group-hover:opacity-100">{d.valueText ?? d.value}</span>
          <span className={cn("w-full rounded-t-sm opacity-75 transition-opacity group-hover:opacity-100", barClass)} style={{ height: `${hi > 0 ? Math.max(d.value > 0 ? 2 : 0, (d.value / hi) * 100) : 0}%`, background: d.color }} />
          <span className={cn("h-4 font-mono text-2xs whitespace-nowrap text-cm-faint", !d.show && "invisible")}>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

const CURVE_W = 600;
const CURVE_H = 160;

/** The median BPM heard at each minute of a session, across sessions, with the middle half of sessions as a band. */
function BpmCurve({ points }: { points: DjStatsCurvePoint[] }) {
  const runs = curveRuns(points);
  const range = curveRange(runs);
  if (!range) return <p className="text-xs text-cm-muted">Χρειάζονται τουλάχιστον τρία sessions με BPM για την καμπύλη.</p>;
  const [lo, hi] = range;
  const span = Math.max(...runs.flat().map(p => p.minute), 1);
  const x = (minute: number) => (minute / span) * CURVE_W;
  const y = (bpm: number) => CURVE_H - ((bpm - lo) / (hi - lo)) * CURVE_H;
  const yTicks = [lo, (lo + hi) / 2, hi];
  return (
    <div>
      <div className="relative pl-9">
        {yTicks.map(t => (
          <span key={t} className="absolute left-0 -translate-y-1/2 font-mono text-2xs tabular-nums text-cm-faint" style={{ top: `${((hi - t) / (hi - lo)) * 100}%` }}>
            {Math.round(t)}
          </span>
        ))}
        <svg viewBox={`0 0 ${CURVE_W} ${CURVE_H}`} preserveAspectRatio="none" className="block h-40 w-full overflow-visible" role="img"
          aria-label={`Διάμεσο BPM ανά λεπτό session, από ${Math.round(lo)} έως ${Math.round(hi)} BPM`}>
          {yTicks.map(t => <line key={t} x1={0} x2={CURVE_W} y1={y(t)} y2={y(t)} stroke="var(--color-cm-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
          {runs.map(run => (
            <polygon key={`b${run[0].minute}`} fill="var(--color-cm-cyan)" fillOpacity={0.14}
              points={[...run.map(p => `${x(p.minute)},${y(p.high)}`), ...[...run].reverse().map(p => `${x(p.minute)},${y(p.low)}`)].join(" ")} />
          ))}
          {runs.map(run => (
            <polyline key={`l${run[0].minute}`} fill="none" stroke="var(--color-cm-cyan)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke"
              points={run.length > 1 ? run.map(p => `${x(p.minute)},${y(p.median)}`).join(" ") : `${x(run[0].minute) - 2},${y(run[0].median)} ${x(run[0].minute) + 2},${y(run[0].median)}`} />
          ))}
        </svg>
      </div>
      <div className="relative mt-1 ml-9 h-4">
        {minuteTicks(span).map(m => (
          <span key={m} className="absolute -translate-x-1/2 font-mono text-2xs text-cm-faint first:translate-x-0" style={{ left: `${(m / span) * 100}%` }}>{minuteLabel(m)}</span>
        ))}
      </div>
      <p className="mt-2 text-2xs text-cm-faint">
        Η γραμμή είναι το διάμεσο BPM που ακουγόταν σε κάθε λεπτό, η σκιά η μέση των sessions. Μόνο όπου έφτασαν τουλάχιστον τρία sessions· ένα BPM κάτω από 95 μετρά διπλό.
      </p>
    </div>
  );
}

type Row = { key: string; text: ReactNode; count: number; onClick?: () => void; action: string };

function TopList({ caption, rows }: { caption: string; rows: Row[] }) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <div className="min-w-0">
      <div className="mb-1.5 micro-caption text-cm-faint">{caption}</div>
      <ol className="space-y-0.5">
        {rows.map(row => {
          const body = (
            <>
              <span className="pointer-events-none absolute inset-y-0.5 left-0 rounded-sm bg-cm-cyan/8" style={{ width: `${(row.count / max) * 100}%` }} />
              <span className="relative min-w-0 flex-1 truncate">{row.text}</span>
              <span className="relative shrink-0 font-mono tabular-nums text-cm-muted">{row.count}</span>
            </>
          );
          const cls = "relative flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-cm-text";
          return (
            <li key={row.key}>
              {row.onClick ? (
                <button type="button" onClick={row.onClick} title={typeof row.text === "string" ? `${row.text} · ${row.action}` : row.action}
                  className={cn(cls, "hover:bg-cm-contrast/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/50")}>{body}</button>
              ) : <div className={cls}>{body}</div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function KeySteps({ steps }: { steps: Stats["key_steps"] }) {
  const total = KEY_STEPS.reduce((sum, s) => sum + steps[s.step], 0);
  if (!total) return <p className="text-xs text-cm-muted">Δεν υπάρχουν ακόμη διαδοχικά κομμάτια σε session.</p>;
  const max = Math.max(1, ...KEY_STEPS.map(s => steps[s.step]));
  return (
    <div className="space-y-2">
      {KEY_STEPS.map(({ step, label, hint }) => (
        <div key={step} title={hint} className="grid grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-xs">
          <span className="truncate text-cm-muted">{label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-[var(--cm-track)]">
            <span className="block h-full rounded-full" style={{ width: `${(steps[step] / max) * 100}%`, background: STEP_COLOR[step] }} />
          </span>
          <span className="text-right font-mono tabular-nums text-cm-text">{share(steps[step], total)} <span className="text-cm-faint">{steps[step]}</span></span>
        </div>
      ))}
      <p className="pt-1 text-2xs text-cm-faint">Από key σε key ανάμεσα σε διαδοχικά κομμάτια του ίδιου session, με το key που δείχνει η συλλογή.</p>
    </div>
  );
}

function Jumps({ jumps }: { jumps: Stats["bpm_jumps"] }) {
  const known = jumps.bins.reduce((sum, b) => sum + b.count, 0);
  if (!known) return <p className="text-xs text-cm-muted">Δεν υπάρχουν ακόμη διαδοχικά κομμάτια με BPM.</p>;
  const labelled = new Set([-jumps.clip, -jumps.clip / 2, 0, jumps.clip / 2, jumps.clip]);
  return (
    <div>
      <Columns height={130} label="Άλματα BPM ανάμεσα σε διαδοχικά tracks"
        data={jumps.bins.map(b => ({
          key: String(b.delta), label: jumpLabel(b.delta, jumps.clip), value: b.count, show: labelled.has(b.delta),
          color: b.delta === 0 ? "var(--color-cm-chartreuse)" : Math.abs(b.delta) >= jumps.clip ? "var(--color-cm-rose)" : "var(--color-cm-cyan)",
          title: `${jumpLabel(b.delta, jumps.clip)} BPM: ${b.count}`,
        }))} />
      <p className="mt-2 text-2xs text-cm-faint">
        {share(jumps.in_pitch_range, known)} των αλλαγών χωρά στο ±8% του pitch fader
        {jumps.median_abs != null && <>, τυπικό άλμα {(Math.round(jumps.median_abs * 10) / 10).toLocaleString("el-GR")} BPM</>}
        {jumps.unknown > 0 && <>; {jumps.unknown} χωρίς BPM δεν μετρούν</>}. Μισό ή διπλό tempo μετρά ως το ίδιο.
      </p>
    </div>
  );
}

function EnergyPosition({ bins }: { bins: number[][] }) {
  const { rated, total } = ratedPlays(bins);
  if (!total) return <p className="text-xs text-cm-muted">Χρειάζονται sessions με τουλάχιστον τρία κομμάτια.</p>;
  const shares = positionShares(bins);
  return (
    <div>
      <div role="img" aria-label="Ζώνες ενέργειας ανά δέκατο του session" className="flex h-32 items-stretch gap-1">
        {shares.map((row, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col-reverse overflow-hidden rounded-sm"
            title={`${i * 10}–${(i + 1) * 10}% του session: ${playsLabel(bins[i].reduce((a, b) => a + b, 0), false)}`}>
            {row.map((part, band) => part > 0 && <span key={band} style={{ height: `${part * 100}%`, background: BAND_COLOR[band] }} />)}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-2xs text-cm-faint"><span>αρχή</span><span>μέση</span><span>τέλος</span></div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-cm-muted">
        {BANDS.energy.map((band, i) => (
          <span key={band.name} className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: BAND_COLOR[i + 1] }} />{band.name}</span>
        ))}
        <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: BAND_COLOR[0] }} />χωρίς βαθμολογία</span>
      </div>
      {rated / total < 0.5 && (
        <p className="mt-2 text-2xs text-cm-faint">Μόνο {share(rated, total)} των αναπαραγωγών έχει ενέργεια· η εικόνα θα καθαρίσει όσο βαθμολογείς.</p>
      )}
    </div>
  );
}

function Pairs({ pairs, onOpenTrack }: { pairs: Stats["pairs"]; onOpenTrack: (id: number) => void }) {
  if (!pairs.length) return <p className="text-xs text-cm-muted">Κανένα ζευγάρι δεν έχει παιχτεί διαδοχικά δύο φορές ακόμη.</p>;
  const name = (track: DjStatsTrack) => (
    <button type="button" onClick={() => onOpenTrack(track.id)} title={`${trackText(track)} · Άνοιγμα στο inspector`}
      className="min-w-0 truncate rounded-sm text-left hover:text-cm-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/50">
      {trackText(track)}
    </button>
  );
  return (
    <ol className="divide-y divide-cm-border rounded-lg border border-cm-border">
      {pairs.map(pair => (
        <li key={`${pair.from.id}-${pair.to.id}`} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 text-xs text-cm-text">
          {name(pair.from)}
          <ArrowRight aria-label="και μετά" className="size-3.5 text-cm-faint" />
          {name(pair.to)}
          <span className="font-mono tabular-nums text-cm-muted">×{pair.count}</span>
        </li>
      ))}
    </ol>
  );
}

function ListButton({ title, text, query, count, onQuery }: { title: string; text: string; query: string; count: number | null; onQuery: (q: string) => void }) {
  return (
    <button type="button" onClick={() => onQuery(query)}
      className="flex flex-col items-start gap-1 rounded-lg border border-cm-border px-4 py-3 text-left hover:bg-cm-contrast/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/50">
      <span className="flex w-full items-baseline justify-between gap-3">
        <span className="text-ui leading-5 font-semibold text-cm-text">{title}</span>
        {count != null && <span className="font-mono text-sm tabular-nums text-cm-cyan">{count}</span>}
      </span>
      <span className="text-xs text-cm-muted">{text}</span>
      <span className="font-mono text-2xs text-cm-faint">{query}</span>
    </button>
  );
}
