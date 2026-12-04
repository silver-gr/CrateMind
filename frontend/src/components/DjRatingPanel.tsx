import { useEffect, useState } from "react";
import { statusAction, writeRating } from "../lib/fastRating";
import { SUBSTYLE_ICON } from "../lib/icons";
import { statusLabel, statusValues, valueLabel } from "../lib/labels";
import type { ChipTone } from "../lib/queryChips";
import { bandAction, roleAction, type TagKeyAction } from "../lib/tagKeys";
import {
  FLOOR_RISK_VALUES, GROUP_LABEL, OLD_ROLE_MEANING, ROLE_FIELD_MEANING, ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, SCALE_MEANING,
  STATUS_FIELD_MEANING, STATUS_MEANING, VOICE_VALUES, bandCaption, oldRoleText, roleParts, type BandScale,
} from "../lib/tasteProfile";
import type { Profile, SoundCloudTrackDetail } from "../lib/types";
import { GlossaryLink } from "./GlossaryLink";
import { MeasuredFactRows } from "./MeasuredFacts";
import { OldProfileFields } from "./OldProfileFields";
import { ProfileSelect } from "./ProfileSelect";
import { FloorRiskSwitch, VoiceChips } from "./TasteOptional";
import { TrackNotes } from "./TrackNotes";
import { BandMeter } from "./ui/BandMeter";
import { GlassPanel } from "./ui/GlassPanel";
import { SectionHeader } from "./ui/SectionHeader";
import { SmartChip } from "./ui/SmartChip";
import { ROLE_LOOK } from "../lib/roleLook";
import { Tip } from "./ui/tooltip";

export const STATUS_TONE: Record<string, ChipTone> = {
  unknown: "muted",
  testing: "blue",
  approved: "cyan",
  weapon: "chartreuse",
  retired: "muted",
  avoid: "rose",
};

const SCALE_LABEL: Record<BandScale, string> = { energy: "Ενέργεια", darkness: "Σκοτεινότητα", melody: "Μελωδία" };

/** A press on a role chip: the lit role is taken away, any other replaces the whole stored value. */
export function rolePress(stored: string | null | undefined, code: string): TagKeyAction {
  return roleAction(roleParts(stored).includes(code) ? null : code);
}

/** The fields of `profile` an action writes, as shown at the press: what the toast's «Αναίρεση» puts back. */
export function shownValues(profile: Partial<Profile> | null | undefined, action: TagKeyAction): Partial<Profile> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(action.patch) as (keyof Profile)[]) out[key] = profile?.[key] ?? null;
  return out as Partial<Profile>;
}

/**
 * Whether the values an action replaces could be written back: the server refuses a role, voice or floor-risk word
 * outside its list unless it is the stored one, so replacing an older word cannot be undone and gets no «Αναίρεση».
 */
export function restorable(profile: Partial<Profile> | null | undefined, action: TagKeyAction): boolean {
  const offered = (value: string | null | undefined, list: readonly string[]) => !value || list.includes(value);
  if ("set_role" in action.patch && oldRoleText(profile?.set_role)) return false;
  if ("vocal_density" in action.patch && !offered(profile?.vocal_density, VOICE_VALUES)) return false;
  if ("crowd_risk" in action.patch && !offered(profile?.crowd_risk, FLOOR_RISK_VALUES)) return false;
  return true;
}

const HEAD = "micro-label text-cm-faint";
const CAPTION = "micro-caption text-cm-faint";

/**
 * One rating row's write. There is no draft and no save button in the DJ inspector: every row writes at once through
 * `writeRating` (the pad banks' path, with «Αναίρεση» in the toast when the replaced values can be written back), and
 * the cards show `detail.profile`, which the Library patches from the `cratemind:profile-updated` event. So a value a
 * deck or a pad wrote meanwhile is never overwritten by an older one.
 */
function useRatingWrite(detail: SoundCloudTrackDetail): (action: TagKeyAction) => void {
  const { track, profile } = detail;
  const target = { id: track.id, title: track.title || track.file_name };
  return (action: TagKeyAction) => {
    void writeRating(action, target, restorable(profile, action) ? shownValues(profile, action) : undefined, "dj");
  };
}

/**
 * The DJ profile's rating card in the Library inspector («Αξιολόγηση κομματιού»): the status, the role right under it,
 * then the three band meters, with no group heads (the owner, 2026-12-05; four groups under heads before). The
 * sub-genre and the measured facts stand in the track card (`DjTrackFacts`), and voice, floor risk and the notes in a
 * card of their own (`DjOptionalPanel`). Therapy keeps ProfileEditor's sliders and «Αποθήκευση προφίλ».
 */
export function DjRatingPanel({ detail }: { detail: SoundCloudTrackDetail }) {
  const profile = detail.profile;
  const write = useRatingWrite(detail);
  const status = profile?.personal_status || "unknown";
  const roles = roleParts(profile?.set_role);
  const oldRole = oldRoleText(profile?.set_role);

  const meter = (scale: BandScale) => (
    <div key={scale} className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <Tip text={SCALE_MEANING[scale]}><span className={CAPTION}>{SCALE_LABEL[scale]}</span></Tip>
        <span className="min-w-0 text-right text-xs text-cm-text">{bandCaption(scale, profile?.[scale])}</span>
      </div>
      <BandMeter scale={scale} layout="labelled" label={SCALE_LABEL[scale]} value={profile?.[scale]}
        onChange={band => write(bandAction(scale, band, "dj"))} className="mt-1 w-full" />
    </div>
  );

  return (
    <GlassPanel className="min-w-0 space-y-3 p-3">
      <SectionHeader className="mb-0" right={<GlossaryLink id="energy" />}>Αξιολόγηση κομματιού</SectionHeader>
      <div>
        <Tip text={STATUS_FIELD_MEANING}><span className={CAPTION}>Κατάσταση</span></Tip>
        <div role="group" aria-label="Κατάσταση" className="mt-1.5 flex flex-wrap justify-center gap-1.5">
          {statusValues("dj").map(s => (
            <SmartChip key={s} tone={STATUS_TONE[s] ?? "muted"} active={status === s} pressed={status === s}
              title={STATUS_MEANING[s]} onClick={() => { if (status !== s) write(statusAction(s, "dj")); }}>
              {statusLabel(s, "dj")}
            </SmartChip>
          ))}
        </div>
      </div>
      <div>
        <Tip text={ROLE_FIELD_MEANING}><span className={CAPTION}>Ρόλος στο set</span></Tip>
        <div role="group" aria-label="Ρόλος στο set" className="mt-1.5 flex flex-wrap justify-center gap-1.5">
          {ROLE_VALUES.map(code => (
            <SmartChip key={code} tone={ROLE_LOOK[code].tone} icon={ROLE_LOOK[code].icon} className="w-[98px] justify-center" active={roles.includes(code)} pressed={roles.includes(code)}
              title={ROLE_MEANING[code]} onClick={() => write(rolePress(profile?.set_role, code))}>
              {ROLE_LABEL[code]}
            </SmartChip>
          ))}
        </div>
        {oldRole && (
          <Tip text={OLD_ROLE_MEANING}>
            <p className="mt-1.5 text-2xs text-cm-faint">Παλιός ρόλος: {oldRole}</p>
          </Tip>
        )}
      </div>
      {(["energy", "darkness", "melody"] as const).map(meter)}
    </GlassPanel>
  );
}

/** Voice, floor risk, the personal notes and the older fields, in a card of their own under the rating card. */
export function DjOptionalPanel({ detail }: { detail: SoundCloudTrackDetail }) {
  const { track } = detail;
  const profile = detail.profile;
  const write = useRatingWrite(detail);
  const storedNotes = profile?.notes ?? "";
  const [notes, setNotes] = useState(storedNotes);
  // A new track, or the stored notes changed elsewhere (an undo): show what is stored.
  useEffect(() => { setNotes(storedNotes); }, [track.id, storedNotes]);

  return (
    <GlassPanel className="min-w-0 space-y-3 p-3">
      <SectionHeader className="mb-0">{GROUP_LABEL.optional}</SectionHeader>
      <VoiceChips value={profile?.vocal_density} onWrite={write} />
      <FloorRiskSwitch profile={profile} onWrite={write} />
      <TrackNotes track={track} notes={notes} onChange={setNotes} plain
        onBlur={() => { if (notes !== storedNotes) write({ patch: { notes: notes || null }, label: "σημειώσεις", optimistic: false }); }} />
      <OldProfileFields profile={profile} onWrite={write} />
    </GlassPanel>
  );
}

/**
 * The track card's own facts, under its key and BPM pills: the sub-genre, then «Μετρημένα» (LUFS when measured, «Mix»
 * and «Μεγαλύτερο break»). The BPM and the key are not repeated here: the pills right above show both, their source
 * in the tooltip and in the card's «Προέλευση» line.
 */
export function DjTrackFacts({ detail, substyles, substyleInfo }: {
  detail: SoundCloudTrackDetail;
  /** The pickable sub-genres and their (i) texts (ProfileEditor's SUBSTYLES / SUBSTYLE_INFO). */
  substyles: string[];
  substyleInfo?: Record<string, { bpm: string; description: string }>;
}) {
  const { track } = detail;
  const write = useRatingWrite(detail);
  const substyle = detail.profile?.psy_substyle ?? "";
  const substyleOptions = substyle && !substyles.includes(substyle) ? [substyle, ...substyles] : substyles;
  const artistSubstyle = track.artist_substyle;

  return (
    <div data-track-facts className="mt-3 space-y-3 border-t border-cm-border pt-3">
      <ProfileSelect
        label="Υποείδος"
        value={substyle}
        options={substyleOptions}
        info={substyleInfo}
        icons={SUBSTYLE_ICON}
        placeholder={artistSubstyle ? `${valueLabel(artistSubstyle)} · από καλλιτέχνη` : undefined}
        onChange={v => { if (v !== substyle) write({ patch: { psy_substyle: v }, label: `υποείδος ${valueLabel(v)}`, optimistic: false }); }}
      />
      <section aria-label={GROUP_LABEL.measured}>
        <h3 className={HEAD}>{GROUP_LABEL.measured}</h3>
        <dl className="mt-1.5 space-y-1.5 text-xs">
          {track.loudness_lufs != null && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className={CAPTION}>LUFS</dt>
              <dd className="font-mono tabular-nums text-cm-text">{track.loudness_lufs.toFixed(1)}</dd>
            </div>
          )}
          <MeasuredFactRows track={track} />
        </dl>
      </section>
    </div>
  );
}
