import { toast } from "sonner";
import { usePref } from "../lib/prefs";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { Switch } from "./ui/switch";
import { MAXIMIZER_BUILT } from "../lib/audio/maximizer";
import { MaximizerControls } from "./MaximizerControls";
import { SettingToggle } from "./settings/SettingRow";

const AUTO_GAIN_HELP = "Εξισορροπεί την ένταση μεταξύ tracks. Η πρώτη μέτρηση αποθηκεύεται για την επόμενη ακρόαση.";
const LIMITER_HELP = "Περιορίζει τις κορυφές της έντασης κατά την αναπαραγωγή.";

/**
 * Auto Gain, Audio Limiter and (personal builds) the Maximizer. `wide`: the low layout of the top bar's popover, the switches
 * in one row with their help as a tooltip; the Maximizer's controls are then the popover's own second column.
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
          <label title={AUTO_GAIN_HELP} className="flex cursor-pointer items-center justify-between gap-3 text-[13px] text-cm-text">
            Auto Gain
            <Switch size="sm" checked={autoGain} onCheckedChange={value => change(value, setAutoGain)} aria-label="Auto Gain" />
          </label>
          <label title={LIMITER_HELP} className="flex cursor-pointer items-center justify-between gap-3 text-[13px] text-cm-text">
            Audio Limiter
            <Switch size="sm" checked={limiter} onCheckedChange={value => change(value, setLimiter)} aria-label="Audio Limiter" />
          </label>
        </div>
        {status && <p role="status" className="text-[11px] leading-snug text-cm-muted">{status}</p>}
      </div>
    );
  }
  // Settings › «Ήχος»: the window's own switch-first rows (SettingToggle), inside its «Ένταση ακρόασης» group.
  return (
    <>
      <SettingToggle label="Auto Gain" help={AUTO_GAIN_HELP} checked={autoGain} onCheckedChange={value => change(value, setAutoGain)} />
      <SettingToggle label="Audio Limiter" help={LIMITER_HELP} checked={limiter} onCheckedChange={value => change(value, setLimiter)} />
      {MAXIMIZER_BUILT && <div className="px-4 py-1.5"><MaximizerControls /></div>}
      {status && <p role="status" className="px-4 py-1 text-xs leading-relaxed text-cm-muted">{status}</p>}
      <p className="px-4 py-1 text-[11px] leading-relaxed text-cm-faint">Μόνο για ακρόαση · τα αρχεία και τα tags δεν αλλάζουν.</p>
    </>
  );
}
