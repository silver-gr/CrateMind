import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCompletenessMetrics } from "../CompletenessSummary";
import { GlassPanel } from "../ui/GlassPanel";
import { GlassCard } from "../ui/GlassCard";
import { MetricCard } from "../ui/MetricCard";
import { SectionHeader } from "../ui/SectionHeader";
import { Separator } from "../ui/separator";
import { IntelRow } from "../ui/IntelRow";
import { Gauge, Bars } from "../ui/Gauge";
import { api } from "../../lib/api";
import { ANALYSIS_FINISHED } from "../../lib/bpmUpdates";
import { TRACKS_REMOVED } from "../../lib/libraryRemoval";
import { METADATA_IMPORTED } from "../../lib/metadataImport";
import { useCapabilities } from "../../lib/capabilities";
import { cn } from "../../lib/cn";
import { ALL_CAMELOT } from "../../lib/camelot";
import { Activity, TriangleAlert } from "../../lib/icons";
import { usePref } from "../../lib/prefs";
import type { ChipTone } from "../../lib/queryChips";
import { BANDS, bandBarQuery, bandBars, bandQuery } from "../../lib/tasteProfile";
import { ATTENTION_QUERIES } from "../../lib/libraryAttention";

// Energy level colours — low (1) → warm (10).
const ENERGY_TONES: ChipTone[] = [
  "blue", "blue", "cyan", "cyan", "chartreuse",
  "chartreuse", "amber", "amber", "magenta", "rose",
];
/** The DJ profile's five energy bands, «ηρεμία» → «αιχμή». */
const ENERGY_BAND_TONES: ChipTone[] = ["blue", "cyan", "chartreuse", "amber", "rose"];

export function StatusPanel({ onQuery, onDuplicates }: {
  onQuery: (query: string) => void;
  onDuplicates: () => void;
}) {
  const { identity } = useCapabilities();
  const completeness = useCompletenessMetrics(identity);
  const nav = useNavigate();
  const [profile] = usePref("libraryProfile");
  const therapy = profile === "therapy";
  const [stats, setStats] = useState<Record<string, number>>({});
  const [dupes, setDupes] = useState<number | null>(null);
  const [attention, setAttention] = useState<Record<string, number | null>>({});
  const [missingCount, setMissingCount] = useState<number | null>(null);
  const [missingError, setMissingError] = useState(false);
  const [energyCounts, setEnergyCounts] = useState<number[]>([]);
  const [keyed, setKeyed] = useState(0);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    api.trackCount("missing")
      .then(({ count }) => { if (active) { setMissingCount(count); setMissingError(false); } })
      .catch(() => { if (active) setMissingError(true); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    let active = true;
    const count = (query: string) => api.trackCount(query).then(result => result.count);
    const countOrZero = (query: string) => count(query).catch(() => 0);
    const statsQueries = {
      tracks: "",
      approved: therapy ? "status:approved,weapon" : "status:approved",
      untagged: "untagged",
      ...(therapy ? {} : { weapons: "weapons" }),
    };
    void Promise.all(Object.entries(statsQueries).map(async ([key, query]) => [key, await count(query)] as const))
      .then(entries => { if (active) setStats(Object.fromEntries(entries)); })
      .catch(() => {});
    void Promise.all(ATTENTION_QUERIES.map(async q => [q.key, await count(q.query).catch(() => null)] as const))
      .then(entries => { if (active) setAttention(Object.fromEntries(entries)); });
    void api.listDuplicates()
      .then(groups => { if (active) setDupes(groups.length); })
      .catch(() => {});
    // The DJ profile counts its five bands (the first includes a stored 0); therapy counts energy:1..10.
    const energyQueries = therapy
      ? Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`)
      : BANDS.energy.map((_, i) => bandQuery("energy", i + 1));
    void Promise.all(energyQueries.map(countOrZero))
      .then(counts => { if (active) setEnergyCounts(counts); });
    void Promise.all(ALL_CAMELOT.map(code => countOrZero(`key:${code}`)))
      .then(counts => { if (active) setKeyed(counts.reduce((sum, n) => sum + n, 0)); });
    return () => { active = false; };
  }, [therapy, revision]);

  // A first scan fills the empty collection's counts. An analysis of a populated collection skips the count fan-out.
  const readEmpty = useRef(false);
  readEmpty.current = stats.tracks === 0;
  useEffect(() => {
    const reload = () => setRevision(n => n + 1);
    const onAnalysisFinished = () => { if (readEmpty.current) reload(); };
    window.addEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    window.addEventListener(TRACKS_REMOVED, reload);
    window.addEventListener(METADATA_IMPORTED, reload);
    return () => {
      window.removeEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
      window.removeEventListener(TRACKS_REMOVED, reload);
      window.removeEventListener(METADATA_IMPORTED, reload);
    };
  }, []);

  const total = stats.tracks ?? 0;
  const untaggedCt = stats.untagged ?? 0;
  const tagCoverage = total > 0 ? (total - untaggedCt) / total : 0;
  const keyCoverage = total > 0 ? keyed / total : 0;
  const approvedRatio = total > 0 ? (stats.approved ?? 0) / total : 0;
  const weaponsRatio = total > 0 ? (stats.weapons ?? 0) / total : 0;

  return (
    <div className="min-w-0 space-y-3 p-3">
      {/* Intelligence Status panel */}
      <GlassPanel className="p-4">
        <SectionHeader
          right={<Activity className="h-3.5 w-3.5 text-cm-faint" />}
        >
          Κατάσταση Νοημοσύνης
        </SectionHeader>

        {/* Coverage gauges (circular) */}
        <div className="mt-3 flex flex-wrap justify-around gap-y-2">
          <Gauge
            value={tagCoverage}
            size={80}
            tone="chartreuse"
            sub="Χαρακτ."
          />
          <Gauge
            value={keyCoverage}
            size={80}
            tone="cyan"
            sub="Key"
          />
          <Gauge
            value={approvedRatio}
            size={80}
            tone="violet"
            sub="Εγκεκρ."
          />
        </div>

        {/* Bangers share: the one ratio the gauges above do not already show */}
        {!therapy && (
          <IntelRow
            label="Bangers / σύνολο"
            value={total > 0 ? `${Math.round(weaponsRatio * 100)}%` : "–"}
            tone="amber"
            pct={weaponsRatio}
            className="mt-2"
          />
        )}

        {/* Energy Balance histogram */}
        {energyCounts.length > 0 && (
          <>
            <Separator className="my-3 opacity-[0.08]" />
            <p className="mb-2 micro-label text-cm-faint">
              {therapy ? "Διέγερση" : "Ισορροπία ενέργειας"}
            </p>
            {therapy ? (
              <Bars
                data={energyCounts.map((c, i) => ({
                  label: String(i + 1),
                  value: c,
                  tone: ENERGY_TONES[i],
                }))}
                height={68}
                onSelect={(lbl) => onQuery(`energy:${lbl}`)}
                className="w-full"
              />
            ) : (
              <Bars
                data={bandBars("energy", energyCounts).map((bar, i) => ({ label: bar.label, value: bar.value, tone: ENERGY_BAND_TONES[i] }))}
                height={68}
                onSelect={(lbl) => {
                  const q = bandBarQuery("energy", lbl);
                  if (q) onQuery(q);
                }}
                className="w-full"
              />
            )}
          </>
        )}
      </GlassPanel>

      {/* Θέλουν προσοχή — one-click counts that open the Library ─────── */}
      <GlassPanel className="p-4">
        <SectionHeader right={<TriangleAlert className="h-3.5 w-3.5 text-cm-faint" />}>
          Θέλουν προσοχή
        </SectionHeader>
        <div className="mt-1 divide-y divide-cm-contrast/6">
          {ATTENTION_QUERIES.map((q) => (
            <AttentionRow
              key={q.key}
              label={q.label}
              count={attention[q.key] === null ? "—" : attention[q.key]}
              title={attention[q.key] === null ? "Δεν ήταν δυνατή η φόρτωση του αριθμού" : undefined}
              onClick={() => onQuery(q.query)}
            />
          ))}
          <AttentionRow
            label="Tracks με αρχείο που λείπει"
            count={missingError ? "—" : missingCount}
            title={missingError ? "Δεν ήταν δυνατή η φόρτωση του αριθμού" : "Σύμφωνα με τον τελευταίο έλεγχο αρχείων"}
            tone="text-cm-rose"
            onClick={() => onQuery("missing")}
          />
          <AttentionRow label="Ύποπτα διπλότυπα" count={dupes} onClick={onDuplicates} />
        </div>
      </GlassPanel>

      {identity && (
        <>
          <GlassCard interactive spotlight>
            <MetricCard
              loading={completeness === null}
              value={completeness?.active_collections ?? "…"}
              className="w-full !border-0 !bg-transparent !bg-none !shadow-none !backdrop-filter-none hover:!translate-y-0"
              label={<span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><span>Καθημερινές λίστες</span><span aria-hidden="true">→</span></span>}
              tone="cyan"
              onClick={() => nav("/collections")}
            />
          </GlassCard>
          <GlassCard interactive spotlight>
            <MetricCard
              loading={completeness === null}
              value={completeness?.source_observations ?? "…"}
              className="w-full !border-0 !bg-transparent !bg-none !shadow-none !backdrop-filter-none hover:!translate-y-0"
              label={<span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><span>Αρχικές παρατηρήσεις στο ιστορικό</span><span aria-hidden="true">→</span></span>}
              tone="violet"
              onClick={() => nav("/collections?all_sources=true")}
            />
          </GlassCard>
        </>
      )}
    </div>
  );
}

/** One «Θέλουν προσοχή» row: a label and its count, opening where the count came from. */
function AttentionRow({ label, count, title, tone = "text-cm-amber", onClick }: {
  label: string;
  count: number | string | null | undefined;
  title?: string;
  tone?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex w-full cursor-pointer items-center justify-between gap-3 py-2 text-left text-xs text-cm-muted transition hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60"
    >
      <span className="min-w-0">{label}</span>
      <span className={cn("shrink-0 font-semibold tabular-nums", typeof count === "number" && count > 0 ? tone : "text-cm-faint")}>
        {typeof count === "number" ? count.toLocaleString("el-GR") : count ?? "…"}
      </span>
    </button>
  );
}
