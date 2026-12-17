import { useState } from "react";
import { toast } from "sonner";
import { getPref, usePref } from "../lib/prefs";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { AUTO_GAIN_TARGET_MAX, AUTO_GAIN_TARGET_MIN } from "../lib/playbackLoudness";
import { Switch } from "./ui/switch";
import { Slider } from "./ui/slider";
import { MAXIMIZER_BUILT } from "../lib/audio/maximizer";
import { MaximizerControls } from "./MaximizerControls";
import { SettingToggle } from "./settings/SettingRow";

const AUTO_GAIN_HELP = "Εξισορροπεί την ένταση μεταξύ κομματιών. Η πρώτη μέτρηση αποθηκεύεται για την επόμενη ακρόαση.";
const AUTO_GAIN_TARGET_LABEL = "Στόχος Auto Gain";
const LIMITER_HELP = "Περιορίζει τις κορυφές της έντασης κατά την αναπαραγωγή.";

function AutoGainTarget({ disabled }: { disabled: boolean }) {
  const [target, setTarget] = usePref("autoGainTargetLufs");
  const [preview, setPreview] = useState<number>();
  const value = disabled ? target : (preview ?? target);
  const text = `${value} LUFS`;

  return (
    <div>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-2 ${disabled ? "opacity-50" : ""}`}>
        <span className="text-xs text-cm-muted">{AUTO_GAIN_TARGET_LABEL}</span>
        <span className="whitespace-nowrap font-mono text-xs tabular-nums text-cm-text">{text}</span>
      </div>
      {/* Radix commits keyboard updates before onValueChange. Only keep uncommitted changes as a preview. */}
      <Slider className="mt-0.5 min-h-6" min={AUTO_GAIN_TARGET_MIN} max={AUTO_GAIN_TARGET_MAX} step={1}
        value={[value]} disabled={disabled} role="group" aria-disabled={disabled}
        aria-label={AUTO_GAIN_TARGET_LABEL} aria-valuetext={text}
        onValueChange={([next]) => setPreview(next === getPref("autoGainTargetLufs") ? undefined : next)}
        onValueCommit={([next]) => { setTarget(next); setPreview(undefined); }}
        onPointerCancel={() => setPreview(undefined)} onLostPointerCapture={() => setPreview(undefined)} />
    </div>
  );
}

/**
 * Auto Gain, Audio Limiter and (personal builds) the Maximizer. `wide`: the low layout of the top bar's popover, the switches
 * in one row with their help under them; the Maximizer's controls are then the popover's own second column.
 */
export function PlaybackOptions({ status, wide = false }: { status?: string; wide?: boolean }) {
  const [autoGain, setAutoGain] = usePref("autoGain");
  const [limiter, setLimiter] = usePref("audioLimiter");
  function change(value: boolean, setter: (value: boolean) => void) {
    // Unlock during the user's gesture; never wait for a loudness request first.
    if (value) void unlockPlaybackAudio().catch(() => toast.error("Πάτησε αναπαραγωγή για ενεργοποίηση της επεξεργασίας ήχου."));
    setter(value);
  }
  if (wide) {
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-5">
          {/* The help is written under each switch (a native tooltip before): the panel explains itself. */}
          <div>
            <label className="flex cursor-pointer items-center justify-between gap-3 text-ui text-cm-text">
              Auto Gain
              <Switch size="sm" checked={autoGain} onCheckedChange={value => change(value, setAutoGain)} aria-label="Auto Gain" />
            </label>
            <p className="mt-1 text-2xs leading-snug text-cm-muted">{AUTO_GAIN_HELP}</p>
            <div className="mt-2"><AutoGainTarget disabled={!autoGain} /></div>
          </div>
          <div>
            <label className="flex cursor-pointer items-center justify-between gap-3 text-ui text-cm-text">
              Audio Limiter
              <Switch size="sm" checked={limiter} onCheckedChange={value => change(value, setLimiter)} aria-label="Audio Limiter" />
            </label>
            <p className="mt-1 text-2xs leading-snug text-cm-muted">{LIMITER_HELP}</p>
          </div>
        </div>
        {status && <p role="status" className="text-2xs leading-snug text-cm-muted">{status}</p>}
      </div>
    );
  }
  // Settings › «Ήχος»: the window's own switch-first rows (SettingToggle), inside its «Ένταση ακρόασης» group.
  return (
    <>
      <SettingToggle label="Auto Gain" help={AUTO_GAIN_HELP} checked={autoGain} onCheckedChange={value => change(value, setAutoGain)} />
      <div className="px-4"><AutoGainTarget disabled={!autoGain} /></div>
      <SettingToggle label="Audio Limiter" help={LIMITER_HELP} checked={limiter} onCheckedChange={value => change(value, setLimiter)} />
      {MAXIMIZER_BUILT && <div className="px-4 py-1.5"><MaximizerControls /></div>}
      {status && <p role="status" className="px-4 py-1 text-xs leading-relaxed text-cm-muted">{status}</p>}
      <p className="px-4 py-1 text-2xs leading-relaxed text-cm-faint">Μόνο για ακρόαση · τα αρχεία και τα tags δεν αλλάζουν.</p>
    </>
  );
}
