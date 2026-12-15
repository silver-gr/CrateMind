import { type CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { BANDS, bandCaption, bandCount, bandOf, type BandScale } from "@/lib/tasteProfile";
import { segmentedValueAt } from "./Segmented";
import { Tip } from "./tooltip";

/**
 * What a press on `band` gives for a meter that shows `value`: the band, or null (clear the rating) when it is the lit
 * one. Keys and pads never clear: they do not go through this.
 */
export function bandPress(scale: BandScale, value: number | null | undefined, band: number): number | null {
  return bandOf(scale, value) === band ? null : band;
}

/** A lit band's colour: band `i` (0-based) of `count`. Also the Library filter's band buttons. */
export function fillColor(scale: BandScale, i: number, count: number): string {
  const t = count > 1 ? i / (count - 1) : 0;
  if (scale === "energy") return `oklch(var(--cm-meter-ramp1) calc(var(--cm-ramp1-from, 205) + var(--cm-ramp1-span, -77) * ${t}))`;
  if (scale === "darkness") return `oklch(var(--cm-meter-ramp2) calc(var(--cm-ramp2-from, 252) + var(--cm-ramp2-span, 48) * ${t}))`;
  return "var(--color-cm-chartreuse)";
}

const CLEAR_HINT = "Πάτα ξανά τη φωτισμένη ζώνη για καθάρισμα.";

/** A suggested band for a meter with no value («Προτάσεις από τον ήχο», lib/ratingHints.ts): 1-based, and the share
 *  of the nearest rated tracks that agree (0..1). */
export type BandHint = { band: number; confidence: number };

/** The suggestion's words: «Πρόταση · 74%», the tooltip's first part and the caption beside the meter. */
export function hintPercent(hint: BandHint): string {
  return `Πρόταση · ${Math.floor(hint.confidence * 100)}%`;
}

/** The tooltip of a suggested band: what it is, why, and that only a press writes it. */
export function hintText(scale: BandScale, hint: BandHint): string {
  const band = BANDS[scale][hint.band - 1];
  return `${hintPercent(hint)}: ${band.name}. ${band.meaning} Το ${Math.floor(hint.confidence * 100)}% λέει πόσο συμφωνούν τα πιο κοντινά βαθμολογημένα κομμάτια σου, στον ήχο και στο BPM· δεν είναι βεβαιότητα. Δεν γράφεται μόνη της: πάτα τη ζώνη για να την κρατήσεις.`;
}

/** The words beside a meter: the stored band's caption, or, with nothing stored and a suggestion, «πρόταση: ροή». */
export function meterCaption(scale: BandScale, value: number | null | undefined, hint: BandHint | null | undefined): string {
  const shown = shownHint(scale, value, hint);
  return shown ? `πρόταση: ${BANDS[scale][shown.band - 1].name}` : bandCaption(scale, value);
}

/** The hint a meter shows: only while nothing is stored, and only for a band the scale has. */
export function shownHint(scale: BandScale, value: number | null | undefined, hint: BandHint | null | undefined): BandHint | null {
  if (hint == null || bandOf(scale, value) != null) return null;
  return hint.band >= 1 && hint.band <= bandCount(scale) ? hint : null;
}

/** The one line a meter says about itself: its tooltip, or its native title on a row a sweeping pointer crosses. */
export function bandMeterText(scale: BandScale, value: number | null | undefined, label: string, interactive: boolean): string {
  const lit = bandOf(scale, value);
  if (lit == null) {
    // Nothing is lit, so the names are the only way to know what a press will give.
    return interactive
      ? `${label}: χωρίς τιμή. Ζώνες: ${BANDS[scale].map(band => band.name).join(" · ")}.`
      : `${label}: χωρίς τιμή`;
  }
  return `${label}: ${bandCaption(scale, value)} — ${BANDS[scale][lit - 1].meaning}${interactive ? ` ${CLEAR_HINT}` : ""}`;
}

/**
 * The DJ profile's meter for a rating read in bands (lib/tasteProfile.ts): five for «Ενέργεια» and «Σκοτεινότητα», three
 * for «Μελωδία». A sibling of `Segmented`, which keeps its ten steps for therapy and the other meters.
 *
 * The stored value is shown in its band and never rewritten: a 0 lights the lowest band, a 7 lights «ώθηση» (and the
 * text says «αποθηκευμένη τιμή 7»), no value lights nothing. With `onChange` it is a setter: a press gives the band
 * (1..count) and a press on the lit band gives null, the one way to clear a rating. The caller turns a band into what is
 * stored with `bandValue`; this component never produces a 0.
 *
 * `layout="meter"`: one row of pills, pressed anywhere along its width (as `Segmented`), the whole meter in one tooltip
 * (`nativeTitle` puts the same text in a plain title, for a list row). `className` sizes the row, `pillClassName` the pills.
 * `layout="labelled"`: one column per band with its name under the pill and a tooltip of its own (the editors).
 */
export function BandMeter({
  scale,
  value,
  label,
  onChange,
  layout = "meter",
  ariaLabel,
  tipSide = "top",
  nativeTitle = false,
  className,
  pillClassName,
  hint,
}: {
  scale: BandScale;
  value?: number | null;
  /** The rating's name («Ενέργεια»): the tooltip's first word and each band's accessible name. */
  label: string;
  onChange?: (band: number | null) => void;
  layout?: "meter" | "labelled";
  ariaLabel?: string;
  tipSide?: "top" | "bottom" | "left" | "right";
  nativeTitle?: boolean;
  className?: string;
  pillClassName?: string;
  /** A suggested band, drawn as a dashed outline while the meter has no value (`layout="labelled"` only). */
  hint?: BandHint | null;
}) {
  const count = bandCount(scale);
  const lit = bandOf(scale, value);
  const suggested = layout === "labelled" ? shownHint(scale, value, hint) : null;
  const bands = BANDS[scale];
  const pillStyle = (i: number): CSSProperties =>
    ({ background: lit != null && i < lit ? fillColor(scale, i, count) : "var(--cm-track)" });
  const pill = cn("h-2 rounded-full transition-colors", pillClassName);

  if (!onChange && lit == null) {
    const text = bandMeterText(scale, value, label, false);
    const empty = (
      <span title={nativeTitle ? text : undefined} className={cn("min-w-0 truncate text-2xs text-cm-muted", className)}>
        <span className="sr-only">{ariaLabel ?? label}: </span>χωρίς τιμή
      </span>
    );
    return nativeTitle ? empty : <Tip text={text} side={tipSide}>{empty}</Tip>;
  }

  const group = { role: "group", "aria-label": ariaLabel ?? label, "aria-description": lit == null ? "Χωρίς τιμή" : undefined };
  const meter = {
    role: "meter", "aria-label": ariaLabel ?? label, "aria-valuemin": 1, "aria-valuemax": count,
    "aria-valuenow": lit ?? undefined, "aria-valuetext": lit == null ? undefined : bands[lit - 1].name,
  };
  if (layout === "labelled") {
    return (
      <div {...(onChange ? group : meter)} className={cn("flex items-start gap-1", className)}>
        {bands.map((band, i) => {
          const on = lit === i + 1;
          const hinted = suggested?.band === i + 1;
          const text = hinted && suggested ? hintText(scale, suggested)
            : `${band.name}: ${band.meaning}${on && onChange ? " Πάτα ξανά για καθάρισμα." : ""}`;
          const face = (
            <>
              <span data-hint={hinted ? "" : undefined} className={cn(pill, "block w-full",
                hinted && "outline-1 outline-offset-2 outline-dashed")}
                style={hinted ? {
                  background: `color-mix(in oklch, ${fillColor(scale, i, count)} 35%, var(--cm-track))`,
                  outlineColor: fillColor(scale, i, count),
                } : pillStyle(i)} />
              <span className={cn("mt-1 block text-center text-2xs leading-tight wrap-anywhere",
                on ? "font-semibold text-cm-text" : hinted ? "text-cm-muted" : "text-cm-faint")}>{band.name}</span>
            </>
          );
          return (
            <Tip key={band.name} text={text} side={tipSide}>
              {onChange ? (
                <button type="button" aria-label={hinted ? `${label}: ${band.name} (πρόταση)` : `${label}: ${band.name}`} aria-pressed={on} data-local-space
                  onClick={() => onChange(bandPress(scale, value, i + 1))}
                  className="min-w-0 flex-1 cursor-pointer rounded-sm pt-1 hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan">
                  {face}
                </button>
              ) : (
                <span className="min-w-0 flex-1 pt-1">{face}</span>
              )}
            </Tip>
          );
        })}
      </div>
    );
  }

  const text = bandMeterText(scale, value, label, !!onChange);
  const row = onChange ? (
    <div {...group} title={nativeTitle ? text : undefined}
      onClick={event => {
        if (event.detail === 0) return; // a keyboard press is the button's own
        const rect = event.currentTarget.getBoundingClientRect();
        const band = segmentedValueAt(event.clientX - rect.left, rect.width, count);
        if (band != null) onChange(bandPress(scale, value, band));
      }}
      className={cn("flex cursor-pointer items-center gap-1", className)}>
      {bands.map((band, i) => (
        <button key={band.name} type="button" aria-label={`${label}: ${band.name}`} aria-pressed={lit === i + 1} data-local-space
          // A pointer click is read by the row from its x; a keyboard press (detail 0) is this band's.
          onClick={event => { if (event.detail === 0) onChange(bandPress(scale, value, i + 1)); }}
          className={cn(pill, "flex-1 cursor-pointer hover:brightness-125")} style={pillStyle(i)} />
      ))}
    </div>
  ) : (
    <div {...meter} title={nativeTitle ? text : undefined}
      className={cn("flex items-center gap-1", className)}>
      {bands.map((band, i) => <span key={band.name} className={cn(pill, "flex-1")} style={pillStyle(i)} />)}
    </div>
  );
  return nativeTitle ? row : <Tip text={text} side={tipSide}>{row}</Tip>;
}

export default BandMeter;
