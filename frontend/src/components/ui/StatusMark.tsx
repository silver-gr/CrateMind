/** React Bits / David Haz. Adapted from 8252a56864a29d98e990b88e7c45bb0ddb81a124 (retrieved 2026-11-30).
 * https://github.com/DavidHDev/react-bits/blob/8252a56864a29d98e990b88e7c45bb0ddb81a124/src/ts-tailwind/Micro/StatusMark/StatusMark.tsx
 * License: MIT + Commons Clause; see src/components/backgrounds/REACT_BITS_LICENSE.txt (public/licenses/react-bits.txt).
 * CrateMind: CSS only (no motion import, nothing written per frame), token colours, a bar for «Διακόπηκε», the caller's
 * Greek text for screen readers, and no strike-through or breathing loop: under reduced motion the mark never moves.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type StatusMarkStatus = "pending" | "running" | "done" | "failed" | "cancelled";
export type StatusMarkGlyph = "none" | "check" | "cross" | "bar";
export type StatusMarkSize = 12 | 14 | 15 | 16;

/** The share of the ring the travelling arc covers while a running job has no known progress. */
export const INDETERMINATE_ARC = 0.3;

export interface StatusMarkGeometry {
  /** The share of the solid ring left undrawn: 1 = nothing drawn, 0 = the whole ring. */
  offset: number;
  /** True only while the job runs with no known progress: the one state in which anything keeps moving. */
  spinning: boolean;
  glyph: StatusMarkGlyph;
}

/** Whether `progress` is a usable 0..1 share (null, undefined and NaN mean "not known"). */
export function knownProgress(progress: number | null | undefined): progress is number {
  return typeof progress === "number" && Number.isFinite(progress);
}

/** What the mark draws for a state. Progress counts only while running; outside 0..1 it is clamped. */
export function markGeometry(status: StatusMarkStatus, progress?: number | null): StatusMarkGeometry {
  switch (status) {
    case "pending":
      return { offset: 1, spinning: false, glyph: "none" };
    case "running":
      return knownProgress(progress)
        ? { offset: 1 - Math.min(1, Math.max(0, progress)), spinning: false, glyph: "none" }
        : { offset: 1 - INDETERMINATE_ARC, spinning: true, glyph: "none" };
    case "done":
      return { offset: 0, spinning: false, glyph: "check" };
    case "failed":
      return { offset: 0, spinning: false, glyph: "cross" };
    case "cancelled":
      return { offset: 1, spinning: false, glyph: "bar" };
  }
}

const TONE: Record<StatusMarkStatus, string> = {
  pending: "text-cm-muted",
  running: "text-cm-cyan",
  done: "text-cm-chartreuse",
  failed: "text-cm-rose",
  cancelled: "text-cm-amber",
};

const GLYPH_PATH: Record<Exclude<StatusMarkGlyph, "none">, string> = {
  check: "M7.5 12.25 10.5 15.25 16.75 8.75",
  cross: "M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5",
  bar: "M8 12H16",
};

/* A glyph is drawn in by its dashoffset (240 ms after a 120 ms wait) and leaves in 160 ms. Under reduced motion it
   is always fully drawn and only fades. A mark that mounts already finished shows its glyph at once. */
const GLYPH =
  "fill-none stroke-current opacity-0 [stroke-dasharray:1_2] [stroke-dashoffset:1.05] [stroke-linecap:round] [stroke-linejoin:round] [transition:stroke-dashoffset_160ms_var(--ease-out),opacity_0ms_linear_160ms] data-[on]:opacity-100 data-[on]:[stroke-dashoffset:0] data-[on]:[transition:stroke-dashoffset_240ms_var(--ease-out)_120ms,opacity_0ms_linear_120ms] motion-reduce:[stroke-dashoffset:0] motion-reduce:[transition:opacity_150ms_ease] motion-reduce:data-[on]:[transition:opacity_150ms_ease]";

export interface StatusMarkProps {
  status: StatusMarkStatus;
  /** 0..1, used only while running; null or undefined = not known (the arc travels). */
  progress?: number | null;
  /** The whole state in Greek for screen readers, built by the caller («Σάρωση: Τρέχει, 41%»). Pass "" when the
   *  text beside the mark already says it all: the drawing is then decoration, hidden from screen readers. */
  srText: string;
  /** Visible text beside the mark, in the mark's colour. With it the drawing is hidden from screen readers and
   *  `srText` is read first, so pass a `srText` that says what the label does not. */
  label?: ReactNode;
  size?: StatusMarkSize;
  className?: string;
}

/**
 * A job's progress and how it ended, in one small ring: dashes while it waits, an arc while it runs, then a check,
 * a cross or a bar. It has no live region of its own: put it in a row that already announces its changes.
 */
export function StatusMark({ status, progress, srText, label, size = 14, className }: StatusMarkProps) {
  const { offset, spinning, glyph } = markGeometry(status, progress);
  const stroke = size === 12 || size === 15 ? 2.5 : 2;
  const r = 10 - stroke / 2;
  // Dashes in user units, as upstream does: WebKit's pathLength on a circle is not relied on.
  const around = 2 * Math.PI * r;
  const units = (share: number) => Number((share * around).toFixed(3));
  const labelled = label !== undefined && label !== null && label !== false;
  const named = !labelled && srText !== "";
  const solid = status === "running" || status === "done" || status === "failed";
  const ring = { cx: 12, cy: 12, r, transform: "rotate(-90 12 12)", strokeWidth: stroke };
  return (
    <span
      data-slot="status-mark"
      data-status={status}
      className={cn("inline-flex items-center gap-1.5 align-middle transition-colors duration-200", TONE[status], className)}
    >
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        className="shrink-0 overflow-visible"
        role={named ? "img" : undefined}
        aria-label={named ? srText : undefined}
        aria-hidden={!named || undefined}
      >
        {/* The track under a running arc, and the faint fill of a finished job. */}
        <circle
          {...ring}
          className="fill-current stroke-current [transition:fill-opacity_180ms_ease,stroke-opacity_200ms_ease]"
          fillOpacity={status === "done" ? 0.1 : 0}
          strokeOpacity={status === "running" ? 0.2 : 0}
        />
        {/* Eight still dashes: waiting, or stopped before the end. */}
        <circle
          {...ring}
          strokeDasharray={`${units(0.3 / 8)} ${units(0.7 / 8)}`}
          className="fill-none stroke-current [stroke-linecap:round] [transition:opacity_200ms_ease]"
          opacity={solid ? 0 : 0.55}
        />
        {/* The solid ring. Its group turns only while the progress is not known, and never under reduced motion. */}
        <g
          data-spinning={spinning ? "" : undefined}
          className={cn("origin-[12px_12px]", spinning && "motion-safe:animate-[spin_1.1s_linear_infinite]")}
        >
          <circle
            {...ring}
            strokeDasharray={`${units(1)} ${units(1)}`}
            className="fill-none stroke-current [stroke-linecap:round] [transition:stroke-dashoffset_300ms_var(--ease-out),opacity_200ms_ease] motion-reduce:[transition:opacity_200ms_ease]"
            strokeDashoffset={units(offset)}
            opacity={solid && offset < 1 ? 1 : 0}
          />
        </g>
        {(Object.keys(GLYPH_PATH) as (keyof typeof GLYPH_PATH)[]).map(name => (
          <path key={name} d={GLYPH_PATH[name]} pathLength={1} strokeWidth={stroke} data-glyph={name} data-on={glyph === name ? "" : undefined} className={GLYPH} />
        ))}
      </svg>
      {labelled && srText !== "" && <span className="sr-only">{srText} </span>}
      {labelled && <span>{label}</span>}
    </span>
  );
}

export default StatusMark;
