import { floorRiskAction, voiceAction } from "../lib/fastRating";
import type { TagKeyAction } from "../lib/tagKeys";
import {
  FLOOR_RISK_LABEL, FLOOR_RISK_MEANING, VOICE_FIELD_MEANING, VOICE_LABEL, VOICE_MEANING, VOICE_VALUES,
  floorRisk, floorRiskFromWeirdness, floorRiskInheritedText, voiceChip, type VoiceValue,
} from "../lib/tasteProfile";
import type { Profile } from "../lib/types";
import { SmartChip } from "./ui/SmartChip";
import { VOICE_TONE } from "../lib/roleLook";
import { Switch } from "./ui/switch";
import { Tip } from "./ui/tooltip";

/** A press on a voice chip: the lit one is taken away, another replaces it. */
export function voicePress(stored: string | null | undefined, voice: VoiceValue): TagKeyAction {
  return voiceAction(stored === voice ? null : voice);
}

/** «Φωνή» (vocal_density), optional: three chips; a press on the lit one clears. `onWrite` is the editor's write path. */
export function VoiceChips({ value, onWrite }: { value: string | null | undefined; onWrite: (action: TagKeyAction) => void }) {
  return (
    <div>
      <Tip text={VOICE_FIELD_MEANING}><span className="micro-caption text-cm-faint">Φωνή</span></Tip>
      <div role="group" aria-label="Φωνή" className="mt-1.5 flex flex-wrap justify-center gap-1.5">
        {VOICE_VALUES.map(voice => (
          <SmartChip key={voice} tone={VOICE_TONE[voice]} active={value === voice} pressed={value === voice}
            title={VOICE_MEANING[voice]} onClick={() => onWrite(voicePress(value, voice))}>
            {VOICE_LABEL[voice]}
          </SmartChip>
        ))}
      </div>
    </div>
  );
}

/**
 * «Ρίσκο για το floor» (crowd_risk), optional: one switch. It is on when the switch was set to on, or, while it was
 * never set, when an old «Ιδιορρυθμία» counts as risk (`floorRisk`; the line under it then says so). Turning it on
 * stores "risky", off stores "ok"; a track never judged shows off, with only the meaning under it.
 */
export function FloorRiskSwitch({ profile, onWrite }: {
  profile: Pick<Profile, "crowd_risk" | "weirdness"> | null | undefined;
  onWrite: (action: TagKeyAction) => void;
}) {
  const inherited = floorRiskFromWeirdness(profile);
  return (
    <div>
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="micro-caption text-cm-faint">{FLOOR_RISK_LABEL}</span>
        <Switch aria-label={FLOOR_RISK_LABEL} checked={floorRisk(profile)} onCheckedChange={on => onWrite(floorRiskAction(on))} />
      </label>
      <p className="mt-1 text-[11px] leading-snug text-cm-faint">{FLOOR_RISK_MEANING}</p>
      {inherited && <p className="mt-0.5 text-[11px] leading-snug text-cm-faint">{floorRiskInheritedText(profile?.weirdness ?? 0)}</p>}
    </div>
  );
}

/** The small chip a set row or a recommendation card shows for «φωνητικό» or «ομιλία»; nothing otherwise. */
export function VoiceTag({ voice }: { voice: string | null | undefined }) {
  const text = voiceChip(voice);
  if (!text) return null;
  return (
    <SmartChip tone={VOICE_TONE[voice as VoiceValue] ?? "violet"} title={VOICE_MEANING[voice as VoiceValue]} className="px-1.5 py-0 text-[10px]">{text}</SmartChip>
  );
}
