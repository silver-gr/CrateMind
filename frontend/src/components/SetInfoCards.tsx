import { GlassPanel } from "./ui/GlassPanel";
import { SectionHeader } from "./ui/SectionHeader";
import Curve from "./Curve";
import { secondCurve, setCurveCopy } from "../lib/setCurves";
import RepeatedArtists from "./RepeatedArtists";
import SetChecks from "./SetChecks";
import SetStoryPanel from "./SetStoryPanel";
import SetKeyPath from "./SetKeyPath";
import { setStats } from "./SetStatsLine";
import { SetClockPanel } from "./SetClockPanel";
import { setClock, withPlan } from "../lib/setClock";
import { bandOf } from "../lib/tasteProfile";
import { getPref, setPref, type Prefs, type SetClockPlan } from "../lib/prefs";
import { listQuality } from "../lib/fileQuality";
import { FileAudio, type AppIcon as LucideIcon } from "../lib/icons";
import type { SetAnalysis, SetTrackRow } from "../lib/types";

function Stat({ label, value, icon: Icon }: { label: string; value: string | number; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-cm-contrast/8 bg-cm-contrast/[0.02] px-2.5 py-2">
      <div className="flex items-center gap-1.5 micro-caption text-cm-faint"><Icon aria-hidden="true" className="h-3 w-3" />{label}</div>
      <div className="mt-0.5 font-mono text-sm tabular-nums text-cm-text">{value}</div>
    </div>
  );
}

const NO_ROWS: SetTrackRow[] = [];

/**
 * The open set's information cards: its story, the curves, «Στατιστικά set» and «Ρολόι βραδιάς». Moved as they were
 * from Set Builder's right panel, which renders them in place, and shown for the active set in the Library's «Set» tab.
 * `rows` may still be the previous set's while `loadedSetId` lags `setId`: the key count and the clock read them only
 * once the set is loaded.
 */
export default function SetInfoCards({ setId, loadedSetId, rows, analysis, libraryProfile, savingOrder, jumpToRow, clockPlan, showStatTiles = true }: {
  setId: number | null;
  loadedSetId: number | null;
  rows: SetTrackRow[];
  analysis: SetAnalysis | null;
  libraryProfile: Prefs["libraryProfile"];
  savingOrder: boolean;
  jumpToRow: (position: number) => void;
  clockPlan: SetClockPlan | null;
  showStatTiles?: boolean;
}) {
  const clockRows = loadedSetId === setId ? rows : NO_ROWS;
  const stats = analysis && showStatTiles ? setStats(analysis, clockRows) : null;
  const files = listQuality(rows.map(row => row.track));
  const clock = clockPlan ? setClock(clockRows.map(row => row.track.duration), clockPlan) : null;
  return (
    <>
      <SetStoryPanel setId={loadedSetId} refreshKey={analysis} />
      {/* set energy curve */}
      <GlassPanel className="p-4">
        <SectionHeader>{setCurveCopy(libraryProfile).heading}</SectionHeader>
        {analysis ? (
          <div className="space-y-3">
            {/* DJ: the curves plot bands (1–5), and the energy line breaks where the style moves more than one rung. Therapy: the raw values, and valence in darkness' place. */}
            {libraryProfile === "dj" ? (
              <Curve values={analysis.energy_curve.map(value => bandOf("energy", value))} min={1} max={5} breaks={analysis.style_breaks}
                color="var(--color-cm-chartreuse)" height={64} />
            ) : (
              <Curve values={analysis.energy_curve} min={0} max={10} color="var(--color-cm-chartreuse)" height={64} />
            )}
            {libraryProfile === "dj" && (analysis.style_breaks?.length ?? 0) > 0 && (
              <p className="text-2xs text-cm-faint">Η γραμμή σπάει όπου το είδος αλλάζει πάνω από ένα σκαλί: η ενέργεια βαθμολογείται μέσα στο είδος κάθε κομματιού.</p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Curve label="BPM" values={analysis.bpm_curve} color="var(--color-cm-blue)" height={28} />
              {libraryProfile === "dj" ? (
                <Curve label="Σκοτεινότητα" values={analysis.darkness_curve.map(value => bandOf("darkness", value))} min={1} max={5} color="var(--color-cm-violet)" height={28} />
              ) : (
                <Curve label={setCurveCopy(libraryProfile).second.label} values={secondCurve(analysis, libraryProfile)} min={0} max={10} color="var(--color-cm-violet)" height={28} />
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-cm-faint">Διάλεξε set για να δεις ανάλυση.</div>
        )}
      </GlassPanel>

      {/* set stats */}
      {analysis && (
        <GlassPanel className="p-4">
          <SectionHeader>Στατιστικά set</SectionHeader>
          {stats && (
            <div className="grid grid-cols-2 gap-2.5">
              <Stat {...stats.duration} />
              <Stat {...stats.tracks} />
              <Stat {...stats.bpm} />
              <Stat {...stats.keys} />
            </div>
          )}
          {files && (
            <p data-set-quality={files.suspect} className="mt-2.5 flex items-start gap-2 text-xs text-cm-amber">
              <FileAudio aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{files.text}</span>
            </p>
          )}

          <SetKeyPath key={setId} rows={rows} disabled={savingOrder}
            onJump={jumpToRow} />

          <RepeatedArtists artists={analysis.repeated_artists} />

          {/* The risk list only: the warnings between neighbours stand on the timeline's pair rows. */}
          {libraryProfile === "dj" && <SetChecks analysis={analysis} rows={rows} onJump={jumpToRow} />}
        </GlassPanel>
      )}

      {setId !== null && (
        <SetClockPanel key={setId} plan={clockPlan} clock={clock} disabled={loadedSetId !== setId}
          onChange={next => setPref("setClocks", withPlan(getPref("setClocks"), setId, next))} />
      )}
    </>
  );
}
