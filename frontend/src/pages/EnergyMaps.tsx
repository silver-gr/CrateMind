import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useReveal } from "../lib/useReveal";
import { ViewHead } from "../components/library/ViewHead";
import { LIMIT_NOTE, narrowQuery, queryHasLimit, type LibraryViewProps } from "../lib/libraryViews";
import { api } from "../lib/api";
import { energyMapAxes, energyMapTitle, type EnergyMapAxes } from "../lib/energyMapAxes";
import { usePref } from "../lib/prefs";
import { cn } from "../lib/cn";
import { BANDS, OLD_ROLE_VALUES, ROLE_VALUES, bandBarQuery, bandBars, bandQuery, roleBars } from "../lib/tasteProfile";
import { GlassPanel } from "../components/ui/GlassPanel";
import { MetricCard } from "../components/ui/MetricCard";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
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
const ROLES: { code: string }[] = [...ROLE_VALUES, ...OLD_ROLE_VALUES].map((code) => ({ code }));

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

  const [energy, setEnergy] = useState<number[]>([]);
  const [second, setSecond] = useState<number[]>([]);
  const [roles, setRoles] = useState<Record<string, number>>({});
  const [grid, setGrid] = useState<number[][]>([]); // [row][col] in display order
  const [total, setTotal] = useState(0);
  const [untagged, setUntagged] = useState(0);
  // The profile the shown numbers were counted for: until the first count lands (and after a change of profile, whose
  // buckets differ) the page shows its skeletons; a new search keeps the last numbers until its own land.
  const [countedFor, setCountedFor] = useState<string | null>(null);
  const loading = countedFor !== profile;
  const [busy, setBusy] = useState(false);
  // Only the latest load may land: a search can change while its 44 or 47 requests are out.
  const latest = useRef(0);

  const containerRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (scope: string) => {
    const id = ++latest.current;
    setBusy(true);
    // Exact bucket counts — NOT a sampled list. Each call is `/tracks/count`, among the tracks `scope` selects.
    const count = (q: string) => api.trackCount(q, scope).then((r) => r.count).catch(() => 0);
    const [energyData, secondData, roleEntries, untaggedR, totalR] = await Promise.all([
      // Therapy counts its ten steps; the DJ profile its five bands (the first from 0, so a stored 0 is counted).
      Promise.all(
        (therapy ? Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`) : BANDS.energy.map((_, i) => bandQuery("energy", i + 1)))
          .map(count),
      ),
      Promise.all(
        (therapy ? Array.from({ length: 10 }, (_, i) => `valence:${i + 1}`) : BANDS.darkness.map((_, i) => bandQuery("darkness", i + 1)))
          .map(count),
      ),
      // Therapy has no set roles: skip the role counts.
      therapy ? Promise.resolve([]) : Promise.all(
        ROLES.map(async (r) => [r.code, await count(`role:${r.code}`)] as const),
      ),
      count("untagged"),
      // The total is the search itself (its `limit:N` included); a blank search counts every track.
      api.trackCount(scope).then((r) => r.count).catch(() => 0),
    ]);

    // 2D grid — 25 parallel exact counts, still cheap.
    const gridData = await Promise.all(
      axes.rows.bands.map((r) =>
        Promise.all(
          axes.cols.bands.map((c) => count(axes.cellQuery(c, r))),
        ),
      ),
    );
    if (id !== latest.current) return;

    setEnergy(energyData);
    setSecond(secondData);
    setRoles(Object.fromEntries(roleEntries));
    setUntagged(untaggedR);
    setTotal(totalR);
    setGrid(gridData);
    setCountedFor(profile);
    setBusy(false);
  }, [axes, therapy, profile]);

  // The first count starts at once; a change of search waits for the typing to settle. Leaving drops any load still out.
  const started = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(query), started.current ? QUERY_SETTLE_MS : 0);
    started.current = true;
    return () => {
      window.clearTimeout(timer);
      latest.current++;
    };
  }, [load, query]);

  // Once on mount: the [data-reveal] wrappers persist through loading.
  useReveal(containerRef);

  const energyTagged = energy.reduce((a, b) => a + b, 0);
  const secondTagged = second.reduce((a, b) => a + b, 0);
  const tagCoverage = total > 0 ? (total - untagged) / total : 0;
  const energyCoverage = total > 0 ? energyTagged / total : 0;
  const secondCoverage = total > 0 ? secondTagged / total : 0;
  const gridMax = Math.max(1, ...grid.flat());

  const TILES: { label: string; value: number | string; tone: ChipTone; icon: IconType }[] = [
    { label: "Tracks", value: loading ? "…" : total, tone: "cyan", icon: Music2 },
    { label: copy.tiles[0], value: loading ? "…" : energyTagged, tone: "amber", icon: Flame },
    { label: copy.tiles[1], value: loading ? "…" : secondTagged, tone: "violet", icon: Moon },
    { label: copy.tiles[2], value: loading ? "…" : untagged, tone: "blue", icon: Tags },
  ];

  const empty = !loading && total === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead className="mx-auto w-full max-w-7xl" title={energyMapTitle(profile)} subtitle={scoped ? `${copy.subtitle}. ${SCOPED}${queryHasLimit(query) ? ` ${LIMIT_NOTE}` : ""}` : copy.subtitle} />

      {/* One scroller of its own; its 96 px bottom keeps the last panel clear of the Library's floating buttons. The
          layout follows the view's own width (`@container/view`, set by the Library), never the window's. */}
      <div ref={containerRef} aria-busy={busy || undefined} className="scroll-fade-y min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      <div className="mx-auto w-full max-w-7xl space-y-6 px-6 pt-3 pb-24">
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
                  <MetricCard value={t.value} label={t.label} icon={t.icon} tone={t.tone} />
                </div>
              ))}
            </div>

            {/* Coverage gauges */}
            <GlassPanel className="p-5" data-reveal>
              <SectionHeader>Κάλυψη χαρακτηρισμού</SectionHeader>
              <div className="flex flex-wrap items-center justify-around gap-4">
                <Gauge value={tagCoverage} size={92} tone="chartreuse" sub="Χαρακτ." />
                <Gauge value={energyCoverage} size={92} tone="amber" sub={copy.gauges[0]} />
                <Gauge value={secondCoverage} size={92} tone="violet" sub={copy.gauges[1]} />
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
                ) : (
                  <Bars
                    data={therapy
                      ? energy.map((c, i) => ({ label: String(i + 1), value: c, tone: ENERGY_TONES[i] }))
                      : bandBars("energy", energy).map((bar, i) => ({ label: bar.label, value: bar.value, tone: ENERGY_BAND_TONES[i] }))}
                    height={140}
                    onSelect={therapy ? (lbl) => go(`energy:${lbl}`) : bandGo("energy")}
                    className="w-full"
                  />
                )}
                <p className="mt-2 text-2xs text-cm-faint">{copy.energyHint}</p>
              </GlassPanel>

              <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Moon className="h-3.5 w-3.5 text-cm-violet" />}>
                  {copy.secondTitle}
                </SectionHeader>
                {loading ? (
                  <div className="h-[140px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : (
                  <Bars
                    data={therapy
                      ? second.map((c, i) => ({ label: String(i + 1), value: c, tone: DARK_TONES[i] }))
                      : bandBars("darkness", second).map((bar, i) => ({ label: bar.label, value: bar.value, tone: DARK_BAND_TONES[i] }))}
                    height={140}
                    onSelect={therapy ? (lbl) => go(`valence:${lbl}`) : bandGo("darkness")}
                    className="w-full"
                  />
                )}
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
                ) : (
                  <Bars
                    data={roleBars(roles).map((bar) => ({ label: bar.label, value: bar.value, tone: ROLE_TONES[bar.code] }))}
                    height={130}
                    onSelect={(lbl) => {
                      const bar = roleBars(roles).find((r) => r.label === lbl);
                      if (bar) go(`role:${bar.code}`);
                    }}
                    className="w-full"
                  />
                )}
                <p className="mt-2 text-2xs text-cm-faint">Κλικ → Αρχεία με <span className="font-mono">role:&lt;ρόλος&gt;</span>.</p>
              </GlassPanel>}

              <GlassPanel className="p-5" data-reveal>
                <SectionHeader right={<Grid3x3 className="h-3.5 w-3.5 text-cm-magenta" />}>
                  {copy.gridTitle}
                </SectionHeader>
                {loading ? (
                  <div className="h-[230px] animate-pulse rounded-xl bg-cm-contrast/[0.03]" />
                ) : (
                  <MapGrid grid={grid} gridMax={gridMax} axes={axes} label={copy.gridLabel} onSelect={go} />
                )}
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
