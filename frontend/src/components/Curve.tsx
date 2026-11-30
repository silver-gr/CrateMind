import { useId } from "react";

interface Props {
  values: (number | null)[];
  min?: number;
  max?: number;
  color?: string;
  label?: string;
  height?: number;
  /** Indexes into `values` where the line breaks: a new run starts at the first observed point at or after one. */
  breaks?: number[];
}

export default function Curve({
  values,
  min,
  max,
  color = "var(--color-cm-cyan)",
  label,
  height = 36,
  breaks,
}: Props) {
  const rawId = useId();
  const gid = `curve-${rawId.replace(/:/g, "")}`;
  const nums = values.map((v) => (v == null ? null : v));
  const present = nums.filter((v): v is number => v != null);
  if (present.length === 0) {
    return (
      <div className="w-full min-w-0">
        {label && <div className="mb-1 text-xs text-cm-muted">{label}</div>}
        <div
          style={{ height }}
          className="grid place-items-center rounded-lg border border-dashed border-cm-border text-[11px] text-cm-faint"
        >
          Χωρίς δεδομένα
        </div>
      </div>
    );
  }
  const lo = min ?? Math.min(...present);
  const hi = max ?? Math.max(...present);
  const span = hi - lo || 1;
  const w = 100;
  // Fit the observed portion to the plot, including when edge tracks lack ratings.
  const observed = nums.flatMap((value, index) => value == null ? [] : [{ value, index }]);
  const firstIndex = observed[0].index;
  const indexSpan = observed[observed.length - 1].index - firstIndex || 1;
  const coords = observed.map(({ value, index }) => ({
    x: ((index - firstIndex) / indexSpan) * w,
    y: height - ((value - lo) / span) * height,
  }));
  // Runs of points drawn as one line each. Without a break there is one run, drawn exactly as before.
  const runs: { x: number; y: number }[][] = [];
  observed.forEach(({ index }, i) => {
    const previous = i > 0 ? observed[i - 1].index : -1;
    if (i === 0 || breaks?.some(b => previous < b && b <= index)) runs.push([]);
    runs[runs.length - 1].push(coords[i]);
  });
  for (const run of runs) {
    if (run.length > 1) continue;
    // A lone point: the whole width when it is the only one, else a short flat mark centred on it.
    const [point] = run;
    if (runs.length === 1) run.push({ ...point, x: w });
    else run.splice(0, 1, { ...point, x: Math.max(0, point.x - 1) }, { ...point, x: Math.min(w, point.x + 1) });
  }
  const shapes = runs.map(run => {
    const line = run.map((p) => `${p.x},${p.y}`).join(" ");
    return { line, area: `${line} ${run[run.length - 1].x},${height} ${run[0].x},${height}` };
  });

  return (
    <div className="w-full min-w-0">
      {label && (
        <div className="mb-1 flex justify-between text-xs text-cm-muted">
          <span>{label}</span>
          <span className="font-mono tabular-nums text-cm-faint">
            {lo.toFixed(0)}–{hi.toFixed(0)}
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${height}`}
        preserveAspectRatio="none"
        className="w-full"
        style={{
          height,
          width: "100%",
          display: "block",
          filter: `drop-shadow(0 0 4px oklch(from ${color} l c h / 0.5))`,
        }}
      >
        <defs>
          <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={height}>
            <stop offset="0%" stopColor={color} stopOpacity={0.5} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {shapes.map(({ area }) => <polygon key={`a${area}`} points={area} fill={`url(#${gid})`} stroke="none" />)}
        {shapes.map(({ line }) => (
          <polyline key={`l${line}`} points={line} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  );
}
