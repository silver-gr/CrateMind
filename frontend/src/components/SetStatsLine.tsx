import { cn } from "../lib/cn";
import { listQuality } from "../lib/fileQuality";
import { Clock, FileAudio, Gauge, KeyRound, ListMusic } from "../lib/icons";
import { formatSetDuration } from "../lib/setDuration";
import { formatSetBpmRange, setKeyStats } from "../lib/setStats";
import type { SetAnalysis, SetTrackRow } from "../lib/types";
import { Tip } from "./ui/tooltip";

/** The same four readings feed the Library's line and Set Builder's tiles. */
export function setStats(analysis: SetAnalysis, rows: readonly SetTrackRow[]) {
  return {
    tracks: { icon: ListMusic, label: "Tracks", value: analysis.track_count },
    duration: { icon: Clock, label: "Διάρκεια", value: formatSetDuration(analysis.total_duration) },
    bpm: { icon: Gauge, label: "BPM", value: formatSetBpmRange(analysis.bpm_curve) },
    keys: { icon: KeyRound, label: "Keys", value: setKeyStats(rows.map(row => row.track)).distinct },
  };
}

export default function SetStatsLine({ analysis, rows, className }: {
  analysis: SetAnalysis;
  rows: readonly SetTrackRow[];
  className?: string;
}) {
  const { tracks, duration, bpm, keys } = setStats(analysis, rows);
  const files = listQuality(rows.map(row => row.track));
  return (
    <div data-set-stats-line className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums text-cm-muted", className)}>
      {[tracks, duration, bpm, keys].map(({ icon: Icon, label, value }) => (
        <span key={label} role="group" aria-label={label} title={label} className="inline-flex items-center gap-1 whitespace-nowrap">
          <Icon aria-hidden="true" className="size-3.5 shrink-0 text-cm-faint" />
          {/* The values bold and in the app's count colour (the owner, 2026-12-12: "color and bold the set stats"). */}
          <span className={value === "—" ? "text-cm-faint" : "font-semibold text-cm-cyan"}>{value}</span>
          {label === "BPM" && value !== "—" && <>{" "}<span className="text-cm-muted">BPM</span></>}
        </span>
      ))}
      {files && (
        <Tip text={files.text}>
          <span role="group" aria-label={files.text} data-set-quality={files.suspect} className="inline-flex items-center gap-1 whitespace-nowrap">
            <FileAudio aria-hidden="true" className="size-3.5 shrink-0 text-cm-amber" />
            <span className="font-semibold text-cm-amber">{files.suspect}</span>
          </span>
        </Tip>
      )}
    </div>
  );
}
