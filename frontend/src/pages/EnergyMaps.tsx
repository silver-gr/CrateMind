import { useCallback, useMemo, useRef, type ComponentType, type ReactNode } from "react";
import { useReveal } from "../lib/useReveal";
import { ViewHead } from "../components/library/ViewHead";
import { LIMIT_NOTE, narrowQuery, queryHasLimit, type LibraryViewProps } from "../lib/libraryViews";
import { api } from "../lib/api";
import { energyMapAxes, energyMapTitle, type EnergyMapAxes } from "../lib/energyMapAxes";
import { readEnergyMap, retainEnergyMap } from "../lib/energyMapCounts";
import { useVerifiedRead } from "../lib/useVerifiedRead";
import { usePref } from "../lib/prefs";
import { cn } from "../lib/cn";
import { bandBarQuery, bandBars, roleBars } from "../lib/tasteProfile";
import { GlassPanel } from "../components/ui/GlassPanel";
import { MetricCard } from "../components/ui/MetricCard";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { ReadFailure } from "../components/ui/ReadFailure";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { Gauge, Bars } from "../components/ui/Gauge";
import type { ChipTone } from "../lib/queryChips";
import {
  BarChart3,
  Flame,
  Moon,
  Waypoints,
  Grid3x3,
  Tags,
  Music2,
} from "../lib/icons";


type IconType = ComponentType<{ className?: string }>;

// Energy 1→10: cool → hot. Mirrors the status drawer's energy ramp.
const ENERGY_TONES: ChipTone[] = [
  "blue", "blue", "cyan", "cyan", "chartreuse",
  "chartreuse", "amber", "amber", "magenta", "rose",
];
// Darkness 1→10: light → deep void.
const DARK_TONES: ChipTone[] = [
  "cyan", "cyan", "blue", "blue", "violet",
  "violet", "violet", "magenta", "magenta", "rose",
];

// The DJ profile's five bands, low → high.
const ENERGY_BAND_TONES: ChipTone[] = ["blue", "cyan", "chartreuse", "amber", "rose"];
const DARK_BAND_TONES: ChipTone[] = ["cyan", "blue", "violet", "magenta", "rose"];

// Set-role buckets, counted via `role:<code>`: the four offered roles, then the three older ones a track may still
// carry (a bar for an older role shows only when it has tracks).
const ROLE_TONES: Record<string, ChipTone> = {
  opener: "blue", bridge: "cyan", reset: "violet", closer: "magenta",
  peak: "chartreuse", builder: "amber", afterhours: "rose",
};

// Page copy per profile. DJ: energy × darkness; therapy: arousal × valence (the second axis is valence).
const COPY = {
  dj: {
    subtitle: "Κατανομή ενέργειας & σκοταδιού — ακριβείς μετρήσεις",
    empty: "Δεν υπάρχουν κομμάτια ακόμη. Κάνε σάρωση ή εισαγωγή και βαθμολόγησε ενέργεια & σκοτάδι για να γεμίσουν οι χάρτες.",
    tiles: ["Με ενέργεια", "Με σκοτάδι", "Χωρίς χαρακτηρισμό"],
    gauges: ["Ενέργεια", "Σκοτάδι"],
    energyTitle: "Κατανομή ενέργειας",
    energyHint: "Κλικ σε μπάρα → Αρχεία φιλτραρισμένα σε αυτή την ενέργεια.",
    secondTitle: "Κατανομή σκοταδιού",
    secondHint: "Κλικ σε μπάρα → Αρχεία φιλτραρισμένα σε αυτό το σκοτάδι.",
    gridTitle: "Ενέργεια × Σκοτάδι",
    gridLabel: "Πλέγμα ενέργειας επί σκοταδιού",
  },
  therapy: {
    subtitle: "Κατανομή διέγερσης & συναισθηματικού σθένους — ακριβείς μετρήσεις",
    empty: "Δεν υπάρχουν κομμάτια ακόμη. Κάνε σάρωση ή εισαγωγή και ταξινόμησε διέγερση & σθένος για να γεμίσουν οι χάρτες.",
    tiles: ["Με διέγερση", "Με σθένος", "Χωρίς χαρακτηρισμό"],
    gauges: ["Διέγερση", "Σθένος"],
    energyTitle: "Κατανομή διέγερσης",
    energyHint: "Κλικ σε μπάρα → Αρχεία φιλτραρισμένα σε αυτή τη διέγερση.",
    secondTitle: "Κατανομή σθένους",
    secondHint: "Κλικ σε μπάρα → Αρχεία φιλτραρισμένα σε αυτό το σθένος.",
    gridTitle: "Διέγερση × Συναισθηματικό σθένος",
    gridLabel: "Πλέγμα διέγερσης επί σθένους",
  },
};

// Added to the subtitle while the Library's search is not blank.
const SCOPED = "Μετράει μόνο τα κομμάτια της τρέχουσας αναζήτησης.";
// A search typed in the Library settles this long before the map counts again (each count is 44 or 47 requests).
const QUERY_SETTLE_MS = 200;
const UNKNOWN = <p className="text-xs text-cm-muted">Δεν υπάρχουν διαθέσιμες μετρήσεις.</p>;
const PREVIOUS = <p className="text-xs text-cm-amber">Προηγούμενη μέτρηση</p>;

function MapCoverage({ reading, loading, tone, label }: {
  reading?: { value: number | null; stale: boolean }; loading: boolean; tone: ChipTone; label: string;
}) {
  return <div className="text-center">
    {reading?.value != null ? <Gauge value={reading.value} size={92} tone={tone} sub={label} />
      : <p className="text-xs text-cm-muted">{label} · {loading ? "…" : "άγνωστο"}</p>}
    {reading?.stale && PREVIOUS}
  </div>;
}

/** The Library's energy view: every count is taken among the tracks its present search shows (all of them while it is
 *  blank), and a bar or a cell narrows that search and returns to the table. */
export default function EnergyMaps({ query, onQuery }: LibraryViewProps) {
  const go = (q: string) => onQuery(narrowQuery(query, q));
  const scoped = query.trim() !== "";
  const [profile] = usePref("libraryProfile");
  const therapy = profile === "therapy";
  const copy = COPY[profile];
  const axes = useMemo(() => energyMapAxes(profile), [profile]);
  const bandGo = (scale: "energy" | "darkness") => (label: string) => {
    const q = bandBarQuery(scale, label);
    if (q) go(q);
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const read = useCallback((signal: AbortSignal) =>
    readEnergyMap(profile, query, (q, scope) => api.trackCount(q, scope, signal)), [profile, query]);
  const { data: counts, state, reload } = useVerifiedRead(read, {
    key: JSON.stringify([profile, query]), delay: QUERY_SETTLE_MS, merge: retainEnergyMap,
  });
  const busy = state === "loading";
  const loading = busy && counts === null;
  const total = counts?.total.value;
  const failed = state === "failed" || (counts !== null && Object.values(counts).some(r => r.value === null || r.stale));
  const energy = counts?.energy.value;
  const second = counts?.second.value;
  const roles = counts?.roles.value;
  const grid = counts?.grid.value;

  // Once on mount: the [data-reveal] wrappers persist through loading.
  useReveal(containerRef);

  const energyTagged = energy?.reduce((a, b) => a + b, 0);
  const secondTagged = second?.reduce((a, b) => a + b, 0);
  const gridMax = grid ? Math.max(1, ...grid.flat()) : 1;
  const countText = (value?: number | null) => value ?? (loading ? "…" : "άγνωστο");

  const TILES: { label: string; value: number | string; stale?: boolean; tone: ChipTone; icon: IconType }[] = [
    { label: "Κομμάτια", value: countText(total), stale: counts?.total.stale, tone: "cyan", icon: Music2 },
    { label: copy.tiles[0], value: countText(energyTagged), stale: counts?.energy.stale, tone: "amber", icon: Flame },
    { label: copy.tiles[1], value: countText(secondTagged), stale: counts?.second.stale, tone: "violet", icon: Moon },
    { label: copy.tiles[2], value: countText(counts?.untagged.value), stale: counts?.untagged.stale, tone: "blue", icon: Tags },
  ];

  const empty = !busy && !failed && total === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead className="mx-auto w-full max-w-7xl" title={energyMapTitle(profile)} subtitle={scoped ? `${copy.subtitle}. ${SCOPED}${queryHasLimit(query) ? ` ${LIMIT_NOTE}` : ""}` : copy.subtitle} />

      {/* One scroller of its own; its 96 px bottom keeps the last panel clear of the Library's floating buttons. The
          layout follows the view's own width (`@container/view`, set by the Library), never the window's. */}
      <div ref={containerRef} aria-busy={busy || undefined} className="scroll-fade-y min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      <div className="mx-auto w-full max-w-7xl space-y-6 px-6 pt-3 pb-24">
        {!busy && failed && <ReadFailure message="Δεν ήταν δυνατή η ανάγνωση όλων των μετρήσεων."
          stale={state === "failed" && counts !== null} onRetry={() => void reload()} />}
        {empty && scoped ? (
          // The search finds nothing: say so, not that the collection is empty.
          <EmptyState icon={BarChart3} title="Κανένα κομμάτι σε αυτή την αναζήτηση">
            Χαλάρωσε το φίλτρο ή άλλαξε την αναζήτηση για να γεμίσουν οι χάρτες.
          </EmptyState>
        ) : empty ? (
          // No track at all: how to add music. (The page's own words stay for a state that could not be read.)
          <EmptyLibraryGate>
            <EmptyState icon={BarChart3} title="Κενή συλλογή">
              {copy.empty}
            </EmptyState>
          </EmptyLibraryGate>
        ) : (
          <>
            {/* Stat strip */}
            <div className="grid grid-cols-2 gap-3 @2xl/view:grid-cols-4">
              {TILES.map((t) => (
                <div key={t.label} data-reveal>
                  <MetricCard value={t.value === "άγνωστο" ? <span className="text-sm">{t.value}</span> : t.value}
                    label={t.label} icon={t.icon} tone={t.tone} hint={t.stale ? PREVIOUS : undefined} />
                </div>
              ))}
            </div>

            {/* Coverage gauges */}
            <GlassPanel className="p-5" data-reveal>
              <SectionHeader>Κάλυψη χαρακτηρισμού</SectionHeader>
              <div className="flex flex-wrap items-center justify-around gap-4">
                <MapCoverage reading={counts?.tagCoverage} loading={loading} tone="chartreuse" label="Χαρακτ." />
                <MapCoverage reading={counts?.energyCoverage} loading={loading} tone="amber" label={copy.gauges[0]} />
                <MapCoverage reading={counts?.secondCoverage} loading={loading} tone="violet" label={copy.gauges[1]} />
              </div>
            </GlassPanel>

            {/* Energy + Darkness histograms */}
            <div className="grid gap-6 @4xl/view:grid-cols-2">
              <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Flame className="h-3.5 w-3.5 text-cm-amber" />}>
                  {copy.energyTitle}
                </SectionHeader>
                {loading ? (
                  <div className="h-[140px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : energy ? (
                  <Bars
                    data={therapy
                      ? energy.map((c, i) => ({ label: String(i + 1), value: c, tone: ENERGY_TONES[i] }))
                      : bandBars("energy", energy).map((bar, i) => ({ label: bar.label, value: bar.value, tone: ENERGY_BAND_TONES[i] }))}
                    height={140}
                    onSelect={therapy ? (lbl) => go(`energy:${lbl}`) : bandGo("energy")}
                    className="w-full"
                  />
                ) : UNKNOWN}
                {counts?.energy.stale && PREVIOUS}
                <p className="mt-2 text-2xs text-cm-faint">{copy.energyHint}</p>
              </GlassPanel>

              <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Moon className="h-3.5 w-3.5 text-cm-violet" />}>
                  {copy.secondTitle}
                </SectionHeader>
                {loading ? (
                  <div className="h-[140px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : second ? (
                  <Bars
                    data={therapy
                      ? second.map((c, i) => ({ label: String(i + 1), value: c, tone: DARK_TONES[i] }))
                      : bandBars("darkness", second).map((bar, i) => ({ label: bar.label, value: bar.value, tone: DARK_BAND_TONES[i] }))}
                    height={140}
                    onSelect={therapy ? (lbl) => go(`valence:${lbl}`) : bandGo("darkness")}
                    className="w-full"
                  />
                ) : UNKNOWN}
                {counts?.second.stale && PREVIOUS}
                <p className="mt-2 text-2xs text-cm-faint">{copy.secondHint}</p>
              </GlassPanel>
            </div>

            {/* Roles (DJ only) + 2D grid */}
            <div className={therapy ? "grid max-w-3xl gap-6" : "grid gap-6 @4xl/view:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"}>
              {!therapy && <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Waypoints className="h-3.5 w-3.5 text-cm-cyan" />}>
                  Ρόλοι στο set
                </SectionHeader>
                {loading ? (
                  <div className="h-[130px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : roles ? (
                  <Bars
                    data={roleBars(roles).map((bar) => ({ label: bar.label, value: bar.value, tone: ROLE_TONES[bar.code] }))}
                    height={130}
                    onSelect={(lbl) => {
                      const bar = roleBars(roles).find((r) => r.label === lbl);
                      if (bar) go(`role:${bar.code}`);
                    }}
                    className="w-full"
                  />
                ) : UNKNOWN}
                {counts?.roles.stale && PREVIOUS}
                <p className="mt-2 text-2xs text-cm-faint">Κλικ → Αρχεία με <span className="font-mono">role:&lt;ρόλος&gt;</span>.</p>
              </GlassPanel>}

              <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Grid3x3 className="h-3.5 w-3.5 text-cm-magenta" />}>
                  {copy.gridTitle}
                </SectionHeader>
                {loading ? (
                  <div className="h-[230px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : grid ? (
                  <MapGrid grid={grid} gridMax={gridMax} axes={axes} label={copy.gridLabel} onSelect={go} />
                ) : UNKNOWN}
                {counts?.grid.stale && PREVIOUS}
              </GlassPanel>
            </div>
          </>
        )}
      </div>
      </div>
    </div>
  );
}

/** 5×5 heat grid: `axes.cols` (low→high) × `axes.rows` (high→low). Each cell = exact count. */
export function MapGrid({
  grid,
  gridMax,
  axes,
  label,
  onSelect,
}: {
  grid: number[][];
  gridMax: number;
  axes: EnergyMapAxes;
  label: string;
  onSelect: (q: string) => void;
}) {
  if (!grid.length) return null;
  const { cols, rows } = axes;
  const colWord = cols.label.toLocaleLowerCase("el");
  const rowWord = rows.label.toLocaleLowerCase("el");
  // The DJ axes name their bands; therapy's show the numbers.
  const colText = (band: [number, number], i: number) => cols.names?.[i] ?? `${band[0]}–${band[1]}`;
  const rowText = (band: [number, number], i: number) => rows.names?.[i] ?? `${band[0]}–${band[1]}`;
  return (
    // Its cells are square, so its height follows its width: kept under 576 px in a wide view.
    <div className="mx-auto w-full max-w-xl space-y-2">
      <div
        className="grid items-stretch gap-1.5"
        style={{ gridTemplateColumns: `auto repeat(5, minmax(0, 1fr))` }}
        role="group"
        aria-label={label}
      >
        {/* corner */}
        <div aria-hidden />
        {/* column band headers */}
        {cols.bands.map((c, cIdx) => (
          <div key={`eh-${c[0]}`} title={cols.names ? `${cols.label} ${c[0]}–${c[1]}` : undefined}
            className={cn("pb-0.5 text-center text-legend text-cm-faint", cols.names ? "truncate" : "font-mono")}>
            {colText(c, cIdx)}
          </div>
        ))}

        {rows.bands.map((r, rIdx) => (
          <FragmentRow key={`row-${r[0]}`}>
            <div title={rows.names ? `${rows.label} ${r[0]}–${r[1]}` : undefined}
              className={cn("flex items-center justify-end pr-1 text-right text-legend leading-tight text-cm-faint", rows.names ? "max-w-16" : "font-mono")}>
              {rowText(r, rIdx)}
            </div>
            {cols.bands.map((c, cIdx) => {
              const count = grid[rIdx]?.[cIdx] ?? 0;
              const intensity = count / gridMax;
              const hue = 200 + cIdx * 22; // cyan → violet across the columns
              // Lightness and opacity come from the theme (index.css): a dark cell that brightens with its count in the
              // dark theme, a pale cell that deepens in the light one, each with its own ink.
              const fill = `oklch(calc(var(--cm-heat-l0) + var(--cm-heat-l1) * ${intensity.toFixed(3)}) ${(0.06 + 0.13 * intensity).toFixed(3)} ${hue} / calc(var(--cm-heat-a0) + var(--cm-heat-a1) * ${intensity.toFixed(3)}))`;
              return (
                <button
                  key={`c-${r[0]}-${c[0]}`}
                  type="button"
                  data-local-space
                  onClick={() => onSelect(axes.cellQuery(c, r))}
                  title={`${colWord} ${colText(c, cIdx)} · ${rowWord} ${rowText(r, rIdx)} → ${count} κομμάτια`}
                  aria-label={cols.names && rows.names
                    ? `${cols.label} ${cols.names[cIdx]}, ${rowWord} ${rows.names[rIdx]}: ${count} κομμάτια`
                    : `${cols.label} ${c[0]} έως ${c[1]}, ${rowWord} ${r[0]} έως ${r[1]}: ${count} κομμάτια`}
                  className="grid aspect-square place-items-center rounded-md border border-[var(--cm-heat-line)] font-mono text-xs tabular-nums text-[var(--cm-heat-ink)] transition hover:brightness-150 light:hover:brightness-95 hover:border-cm-cyan/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/50"
                  style={{ background: fill }}
                >
                  {count > 0 ? count : ""}
                </button>
              );
            })}
          </FragmentRow>
        ))}
      </div>
      <div className="flex items-center justify-between text-2xs text-cm-faint">
        <span>{cols.legend}</span>
        <span>{rows.legend}</span>
      </div>
    </div>
  );
}

// CSS-grid rows need their cells as direct children of the grid; group via fragment.
function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
