import { useEffect, useState } from "react";
import { SettingsLink } from "../components/SettingsLink";
import { api } from "../lib/api";
import type { KeyStats } from "../lib/types";
import { GlassPanel } from "../components/ui/GlassPanel";
import { MetricCard } from "../components/ui/MetricCard";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { Button, buttonVariants } from "../components/ui/button";
import { ViewHead } from "../components/library/ViewHead";
import { GlossaryLink } from "../components/GlossaryLink";
import { Gauge } from "../components/ui/Gauge";
import { KeyWheel } from "../components/ui/KeyWheel";
import { ALL_CAMELOT, CAMELOT_TO_MUSICAL, toCamelot, camelotCode, keyColor, neighbors } from "../lib/camelot";
import { cn } from "../lib/cn";
import { KeyRound, ArrowRight, Compass, Music2, RefreshCw, TriangleAlert } from "../lib/icons";
import { LoadingLine } from "../components/ui/LoadingLine";
import { LIMIT_NOTE, narrowQuery, queryHasLimit, type LibraryViewProps } from "../lib/libraryViews";

const fmt = (n: number) => n.toLocaleString("el-GR");
const NEIGHBOR_LABELS = ["Επόμενο στον κύκλο (+1)", "Προηγούμενο στον κύκλο (−1)", "Σχετικό major / minor"];
// The view's own width decides its layout (the Library's side panels take part of the window): `@xl/view` is 576 px.
const METRIC_CLASS = "p-2 [&_.text-4xl]:text-2xl [&_.text-sm]:text-xs [&_svg]:hidden @xl/view:p-4 @xl/view:[&_.text-4xl]:text-4xl @xl/view:[&_.text-sm]:text-sm @xl/view:[&_svg]:block";

function KeySelection({ code, counts, onSelect, onShow }: {
  code: string;
  counts: Record<string, number>;
  onSelect: (code: string) => void;
  /** Shows the key's tracks in the Library's table. */
  onShow: (code: string) => void;
}) {
  const cam = toCamelot(code)!;
  const count = counts[code] ?? 0;
  return (
    <GlassPanel strong className="p-5">
      <SectionHeader>Επιλεγμένο key</SectionHeader>
      <div aria-live="polite" aria-atomic="true" className="mb-5 flex items-center gap-4">
        <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-cm-cyan/10 font-mono text-2xl font-bold text-cm-cyan">
          {code}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-xl font-semibold text-cm-text">{CAMELOT_TO_MUSICAL[code]}</h3>
          <p className="text-sm text-cm-muted">{cam.side === "A" ? "Minor" : "Major"} · {fmt(count)} {count === 1 ? "κομμάτι" : "κομμάτια"}</p>
        </div>
      </div>
      {count > 0 ? (
        <Button className="w-full bg-cm-cyan text-cm-bg hover:bg-cm-cyan/85" onClick={() => onShow(code)}>
          Προβολή {fmt(count)} {count === 1 ? "track" : "tracks"} <ArrowRight aria-hidden="true" />
        </Button>
      ) : (
        <Button disabled className="w-full">Δεν υπάρχουν tracks σε {code}</Button>
      )}
      <h3 className="mt-6 mb-3 text-ui leading-5 font-semibold text-cm-text">Αρμονικά γειτονικά keys</h3>
      <ul className="divide-y divide-cm-border">
        {neighbors(cam).map(camelotCode).map((neighbor, i) => (
          <li key={neighbor}>
            <button
              type="button"
              onClick={() => onSelect(neighbor)}
              aria-label={`${neighbor}, ${CAMELOT_TO_MUSICAL[neighbor]}, ${NEIGHBOR_LABELS[i]}, ${fmt(counts[neighbor] ?? 0)} κομμάτια`}
              className="flex min-h-16 w-full items-center gap-3 rounded-md px-1 py-3 text-left transition-colors hover:bg-cm-cyan/5 focus-visible:outline-2 focus-visible:outline-cm-cyan"
            >
              <span className="w-10 shrink-0 font-mono text-base font-semibold text-cm-cyan">{neighbor}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-cm-text">{CAMELOT_TO_MUSICAL[neighbor]}</span>
                <span className="block text-xs text-cm-muted">{NEIGHBOR_LABELS[i]}</span>
              </span>
              <span className="font-mono text-sm tabular-nums text-cm-muted">{fmt(counts[neighbor] ?? 0)}</span>
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-cm-muted" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs leading-relaxed text-cm-muted">
        Η αρμονική γειτνίαση είναι οδηγός μίξης. Έλεγξε επίσης BPM, φράση και το αποτέλεσμα με ακρόαση.
      </p>
    </GlassPanel>
  );
}

/** The Key & Harmony view of the Library: the keys of the tracks the Library's search shows (every track for a blank search). */
export default function KeyHarmony({ query, onQuery }: LibraryViewProps) {
  const [stats, setStats] = useState<KeyStats | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    api.keyStats(controller.signal, query).then((data) => {
      if (controller.signal.aborted) return;
      setStats(data);
      const mostCommon = ALL_CAMELOT.filter((code) => data.counts[code] > 0)
        .sort((a, b) => data.counts[b] - data.counts[a])[0];
      // A key the new search still holds stays chosen; otherwise its most common key.
      setSelected((current) => (current && data.counts[current] > 0 ? current : mostCommon ?? current));
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision, query]);

  const scoped = query.trim() !== "";
  // Only the first load blanks the view: a new search keeps the last numbers on screen (aria-busy) until its own land.
  const cold = loading && stats === null;
  const showKey = (code: string) => onQuery(narrowQuery(query, `key:${code}`));

  const distinct = Object.values(stats?.counts ?? {}).filter((count) => count > 0).length;
  const coverage = stats?.total ? stats.keyed / stats.total : 0;
  const byHand = stats?.manual ?? 0; // keys picked by hand: the cell shows only once there is one
  const byKeynet = stats?.keynet ?? 0; // KeyNet's keys shown in CrateMind's place: the cell shows only once there is one
  // One column per cell at the widest size (literal classes), so «Μη αναγνωρίσιμη τιμή» never wraps alone.
  const wideColumns = ["@6xl/view:grid-cols-6", "@6xl/view:grid-cols-7", "@6xl/view:grid-cols-8"][(byHand > 0 ? 1 : 0) + (byKeynet > 0 ? 1 : 0)];
  const ranked = ALL_CAMELOT.filter((code) => (stats?.counts[code] ?? 0) > 0)
    .sort((a, b) => stats!.counts[b] - stats!.counts[a]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={loading}>
      <ViewHead
        className="mx-auto w-full max-w-7xl"
        title="Αρμονία"
        subtitle={scoped
          ? `Τα keys των κομματιών της αναζήτησης. Καθάρισε την αναζήτηση για όλη τη συλλογή.${queryHasLimit(query) ? ` ${LIMIT_NOTE}` : ""}`
          : "Εξερεύνησε τα keys σου και βρες αρμονικά ταιριάσματα."}
        actions={<>
          <GlossaryLink id="key" />
          <Button variant="outline" size="sm" aria-label="Ανανέωση δεδομένων" disabled={loading} onClick={() => setRevision((r) => r + 1)}>
            <RefreshCw aria-hidden="true" className={loading ? "motion-safe:animate-spin" : ""} /><span>Ανανέωση</span>
          </Button>
        </>}
      />

      {/* One scroller of its own; its bottom padding keeps the last row clear of the Library's floating buttons. */}
      <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 px-6 pt-5 pb-28">
        {error ? (
          <div role="alert">
            <EmptyState icon={TriangleAlert} title="Δεν φορτώθηκαν τα δεδομένα των keys" action={
              <Button variant="outline" onClick={() => setRevision((r) => r + 1)}>Δοκίμασε ξανά</Button>
            }>
              Δεν ήταν δυνατή η σύνδεση με τη συλλογή. Δοκίμασε ξανά για να δεις τις μετρήσεις.
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 @xl/view:gap-3">
              <MetricCard className={METRIC_CLASS} label={<><span className="@xl/view:hidden">Σύνολο</span><span className="hidden @xl/view:inline">{scoped ? "Tracks στην αναζήτηση" : "Tracks στη συλλογή"}</span></>} value={fmt(stats?.total ?? 0)} icon={Music2} tone="cyan" loading={cold} />
              <MetricCard className={METRIC_CLASS} label={<><span className="@xl/view:hidden">Με key</span><span className="hidden @xl/view:inline">Με αναγνωρίσιμο key</span></>} value={fmt(stats?.keyed ?? 0)} icon={KeyRound} tone="chartreuse" loading={cold} />
              <MetricCard className={METRIC_CLASS} label={<><span className="@xl/view:hidden">Keys</span><span className="hidden @xl/view:inline">Διαφορετικά keys</span></>} value={`${distinct}/24`} icon={Compass} tone="violet" loading={cold} />
            </div>

            {cold ? (
              <LoadingLine label="Φόρτωση κατανομής keys…" />
            ) : stats && stats.total === 0 && scoped ? (
              // A search that matches nothing is not an empty library.
              <EmptyState icon={KeyRound} title="Κανένα κομμάτι δεν ταιριάζει με την αναζήτηση">
                Άλλαξε ή καθάρισε την αναζήτηση για να δεις τα keys της συλλογής.
              </EmptyState>
            ) : stats && stats.total === 0 ? (
              // No track at all: how to add music. (The older words stay for a state that could not be read.)
              <EmptyLibraryGate>
                <EmptyState icon={KeyRound} title="Η συλλογή είναι κενή" action={
                  <SettingsLink to="/settings?section=folders" className={buttonVariants({ variant: "outline" })}>Άνοιγμα ρυθμίσεων</SettingsLink>
                }>
                  Πρόσθεσε τη συλλογή σου από τις ρυθμίσεις για να εξερευνήσεις τα keys της.
                </EmptyState>
              </EmptyLibraryGate>
            ) : stats && stats.keyed === 0 ? (
              <EmptyState icon={KeyRound} title="Δεν βρέθηκαν αναγνωρίσιμα keys" action={
                <SettingsLink to="/settings?section=analysis" className={buttonVariants({ variant: "outline" })}>Άνοιγμα ρυθμίσεων</SettingsLink>
              }>
                {`Διαβάζουμε key από τα metadata ή την ανάλυση ήχου. Χωρίς key: ${fmt(stats.missing)} κομμάτια. Μη αναγνωρίσιμες τιμές: ${fmt(stats.unrecognized)}. Μπορείς να ξεκινήσεις ανάλυση από τις ρυθμίσεις.`}
              </EmptyState>
            ) : stats && (
              <>
                <GlassPanel className="p-4 @xl/view:p-5">
                  <div className="flex flex-col gap-5 @4xl/view:flex-row @4xl/view:items-center">
                    <div className="flex items-center gap-3 @4xl/view:max-w-72">
                      <Gauge value={coverage} size={60} tone="cyan" label={`${(coverage * 100).toLocaleString("el-GR", { maximumFractionDigits: 2 })}%`} className="shrink-0" />
                      <div><h2 className="text-ui leading-5 font-semibold text-cm-text">{scoped ? "Κάλυψη αναζήτησης" : "Κάλυψη συλλογής"}</h2><p className="mt-1 text-xs leading-relaxed text-cm-muted">Πρώτα το key που διάλεξες με το χέρι, μετά τα metadata· μετά το key στο οποίο συμφωνούν δύο από τις αναλύσεις CrateMind, KeyNet, djay και Traktor. Τα keys της ανάλυσης είναι εκτιμήσεις.</p></div>
                    </div>
                    <dl className={cn("grid flex-1 grid-cols-2 gap-4 @xl/view:grid-cols-3", wideColumns)}>
                      {([...(byHand > 0 ? [["Με το χέρι", byHand] as const] : []), ["Από metadata", stats.metadata], ["Από djay", stats.djay], ["Από Traktor", stats.traktor ?? 0], ["Από ανάλυση ήχου", stats.analyzed], ...(byKeynet > 0 ? [["Από KeyNet", byKeynet] as const] : []), ["Χωρίς key", stats.missing], ["Μη αναγνωρίσιμη τιμή", stats.unrecognized]] as const).map(([label, value]) => (
                        <div key={label}><dt className="text-xs text-cm-muted">{label}</dt><dd className="mt-1 font-mono text-lg tabular-nums text-cm-text">{fmt(value)}</dd></div>
                      ))}
                    </dl>
                  </div>
                </GlassPanel>
                <div className="grid items-start gap-5 @4xl/view:grid-cols-[minmax(0,1fr)_340px]">
                  <GlassPanel strong className="min-w-0 p-4 @xl/view:p-5">
                    <SectionHeader right={<span className="text-xs text-cm-muted">{fmt(distinct)} από 24 keys</span>}>Τροχός Camelot</SectionHeader>
                    <p id="wheel-instructions" className="mb-4 text-sm text-cm-muted">
                      Διάλεξε key για να δεις τα κομμάτια και τους αρμονικούς γείτονές του.
                    </p>
                    <div className="mx-auto max-w-[400px]">
                      <KeyWheel counts={stats.counts} selected={selected} onSelect={setSelected} size={400} className="h-auto w-full" />
                    </div>
                    <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-cm-muted">
                      <span>A · Minor (εσωτερικά)</span><span>B · Major (εξωτερικά)</span>
                    </div>
                    <p className="mt-3 text-center text-xs leading-relaxed text-cm-muted">
                      Φωτεινότητα = πλήθος κομματιών. Το επιλεγμένο key έχει παχύ περίγραμμα, οι γείτονες διακεκομμένο.
                    </p>
                  </GlassPanel>

                  <div className="min-w-0">
                    {selected && <KeySelection code={selected} counts={stats.counts} onSelect={setSelected} onShow={showKey} />}
                  </div>
                </div>

                <GlassPanel className="p-4 @xl/view:p-5">
                  <SectionHeader>Keys ανά πλήθος tracks</SectionHeader>
                  <div className="grid gap-2 @xl/view:grid-cols-2 @4xl/view:grid-cols-3">
                    {ranked.map((code) => (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={selected === code}
                        onClick={() => setSelected(code)}
                        className={cn("relative isolate flex min-h-12 items-center gap-3 overflow-hidden rounded-lg border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan", selected === code ? "border-cm-cyan bg-cm-cyan/10" : "border-cm-border hover:border-cm-cyan/50")}
                      >
                        <span aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 bg-cm-cyan/5" style={{ width: `${stats.counts[code] / stats.counts[ranked[0]] * 100}%` }} />
                        <span className="w-9 shrink-0 font-mono font-semibold" style={{ color: keyColor(code) }}>{code}</span>
                        <span className="flex-1 text-sm text-cm-muted">{CAMELOT_TO_MUSICAL[code]}</span>
                        <span className="font-mono text-sm tabular-nums text-cm-text">{fmt(stats.counts[code])}</span>
                      </button>
                    ))}
                  </div>
                </GlassPanel>
              </>
            )}
          </>
        )}
      </div>
      </div>
    </div>
  );
}
