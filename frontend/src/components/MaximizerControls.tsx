import { useId, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { usePref } from "../lib/prefs";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { useMasterHostState } from "../lib/masterHost";
import { CEILING_RANGE, TARGET_RANGE, subscribeMaximizerMeters } from "../lib/useMaximizer";
import type { MaximizerMeters } from "../lib/audio/maximizer";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

export const MAXIMIZER_HOST_HINT = "Δεν εφαρμόζεται όσο ο ήχος περνά από plugins VST3· τη θέση του έχει το slot Master.";
/** True while the VST3 plugins start or run: the Maximizer is out of the path then, and its pref stays as it is. */
export const useMaximizerHostLock = () => useMasterHostState().status !== "off";

/** The bar's full width, in dB of gain reduction. */
const GR_SPAN_DB = 12;
/** Limiter plus brickwall gain reduction, in dB (≥ 0). */
const reductionDb = (meters: MaximizerMeters | null) => meters ? Math.max(0, -(meters.limiterDb + meters.brickwallDb)) : 0;

/** Thin gain-reduction bar, growing from the right. Meter packets update the fill without React commits. */
export function MaximizerReductionBar({ className = "" }: { className?: string }) {
  const fill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = fill.current;
    if (!el) return;
    let shown: string | undefined;
    el.style.transition = "none";
    const unsubscribe = subscribeMaximizerMeters(meters => {
      const scale = Math.min(1, reductionDb(meters) / GR_SPAN_DB);
      const transform = `scaleX(${scale.toFixed(3)})`;
      if (transform !== shown) el.style.transform = shown = transform;
    });
    // Apply the seeded transform before restoring the transition for subsequent packets.
    void el.offsetWidth;
    el.style.transition = "";
    return unsubscribe;
  }, []);
  return (
    <span aria-hidden className={`relative block h-1 overflow-hidden rounded-full bg-cm-track ${className}`}>
      <span ref={fill} className="absolute inset-0 origin-right bg-cm-amber transition-transform duration-150 ease-out motion-reduce:transition-none"
        style={{ transform: "scaleX(0.000)" }} />
    </span>
  );
}

export function MeterReadout() {
  const reduction = useRef<HTMLSpanElement>(null);
  const loudness = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const reductionEl = reduction.current;
    const loudnessEl = loudness.current;
    if (!reductionEl || !loudnessEl) return;
    let shownReduction: string | undefined;
    let shownLoudness: string | undefined;
    return subscribeMaximizerMeters(meters => {
      const nextReduction = meters ? `${reductionDb(meters).toFixed(1)} dB` : "—";
      const nextLoudness = meters && meters.lufsOut > -69.9 ? `${meters.lufsOut.toFixed(1)} LUFS` : "—";
      if (nextReduction !== shownReduction) reductionEl.textContent = shownReduction = nextReduction;
      if (nextLoudness !== shownLoudness) loudnessEl.textContent = shownLoudness = nextLoudness;
    });
  }, []);
  return (
    <div className="space-y-1.5 text-2xs text-cm-muted">
      <div className="flex items-baseline justify-between gap-2">
        <span>Μείωση στάθμης</span>
        <span ref={reduction} className="font-mono tabular-nums text-cm-text" />
      </div>
      <MaximizerReductionBar />
      <div className="flex items-baseline justify-between gap-2">
        <span>Ένταση εξόδου</span>
        <span ref={loudness} className="font-mono tabular-nums text-cm-text" />
      </div>
    </div>
  );
}

function LevelSlider({ label, value, text, range, step, disabled, onChange }: {
  label: string; value: number; text: string; range: { min: number; max: number }; step: number; disabled: boolean; onChange: (value: number) => void;
}) {
  return (
    <div>
      {/* The Slider dims itself when disabled; its caption follows. */}
      <div className={`flex items-baseline justify-between gap-2 ${disabled ? "opacity-50" : ""}`}>
        <span className="text-2xs text-cm-muted">{label}</span>
        <span className="font-mono text-2xs tabular-nums text-cm-text">{text}</span>
      </div>
      <Slider className="mt-2" min={range.min} max={range.max} step={step} value={[value]} disabled={disabled}
        onValueChange={([next]) => onChange(next)} aria-label={label} aria-valuetext={text} />
    </div>
  );
}

/** The built-in Maximizer on the master bus: switch, target, ceiling and its meters. */
export function MaximizerControls() {
  const [on, setOn] = usePref("maximizer");
  const [targetDb, setTargetDb] = usePref("maximizerTargetDb");
  const [ceilingDb, setCeilingDb] = usePref("maximizerCeilingDb");
  const locked = useMaximizerHostLock();
  const hintId = useId();
  function toggle(value: boolean) {
    // Unlock inside the click itself; the controller acts once the context runs.
    if (value) void unlockPlaybackAudio().catch(() => toast.error("Πάτησε αναπαραγωγή για ενεργοποίηση της επεξεργασίας ήχου."));
    setOn(value);
  }
  return (
    <div className="space-y-3">
      <label className={`flex items-start justify-between gap-3 ${locked ? "cursor-not-allowed" : "cursor-pointer"}`}>
        <span className="min-w-0">
          <span className={`block text-xs font-medium ${locked ? "text-cm-muted" : "text-cm-text"}`}>Maximizer</span>
          <span className="mt-1 block text-2xs leading-relaxed text-cm-muted">Σταθερή ένταση και όριο κορυφών στη συνολική έξοδο όλων των decks.</span>
        </span>
        <Switch size="sm" className="mt-0.5" checked={on} onCheckedChange={toggle} disabled={locked}
          aria-label="Maximizer" aria-describedby={locked ? hintId : undefined} />
      </label>
      {locked && <p id={hintId} className="text-2xs leading-relaxed text-cm-amber">{MAXIMIZER_HOST_HINT}</p>}
      <LevelSlider label="Στόχος έντασης" value={targetDb} text={`${targetDb.toFixed(0)} LUFS`} range={TARGET_RANGE} step={1} disabled={locked} onChange={setTargetDb} />
      <LevelSlider label="Οροφή" value={ceilingDb} text={`${ceilingDb.toFixed(1)} dB`} range={CEILING_RANGE} step={0.1} disabled={locked} onChange={setCeilingDb} />
      <MeterReadout />
    </div>
  );
}
