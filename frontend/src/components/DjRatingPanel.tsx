import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { statusAction, writeRating } from "../lib/fastRating";
import { SUBSTYLE_ICON } from "../lib/icons";
import { statusLabel, statusValues, valueLabel } from "../lib/labels";
import type { ChipTone } from "../lib/queryChips";
import { bandAction, roleAction, type TagKeyAction } from "../lib/tagKeys";
import {
  FLOOR_RISK_VALUES, GROUP_LABEL, OLD_ROLE_MEANING, ROLE_FIELD_MEANING, ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, SCALE_MEANING,
  STATUS_FIELD_MEANING, STATUS_MEANING, VOICE_VALUES, oldRoleText, roleParts, type BandScale,
} from "../lib/tasteProfile";
import type { Profile, SoundCloudTrackDetail } from "../lib/types";
import { GlossaryLink } from "./GlossaryLink";
import { OldProfileFields } from "./OldProfileFields";
import { ProfileSelect } from "./ProfileSelect";
import { FloorRiskSwitch, VoiceChips } from "./TasteOptional";
import { TrackNotes } from "./TrackNotes";
import { BandMeter, meterCaption } from "./ui/BandMeter";
import { usePref } from "../lib/prefs";
import { useRatingHints } from "../lib/ratingHints";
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
 * sub-genre (`DjTrackFacts`) and the measured facts (`MeasuredFactChips`) stand in the track card, and voice, floor
 * risk, the tags and the notes in a card of their own (`DjOptionalPanel`). Therapy keeps ProfileEditor's sliders and «Αποθήκευση προφίλ».
 */
export function DjRatingPanel({ detail }: { detail: SoundCloudTrackDetail }) {
  const profile = detail.profile;
  const write = useRatingWrite(detail);
  const status = profile?.personal_status || "unknown";
  const roles = roleParts(profile?.set_role);
  const oldRole = oldRoleText(profile?.set_role);
  const [hintsOn] = usePref("ratingHints");
  const hints = useRatingHints(detail.track.id, hintsOn)?.hints;

  const meter = (scale: BandScale) => (
    <div key={scale} className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <Tip text={SCALE_MEANING[scale]}><span className={CAPTION}>{SCALE_LABEL[scale]}</span></Tip>
        <span className={cn("min-w-0 text-right text-xs", profile?.[scale] == null && hints?.[scale] ? "text-cm-faint" : "text-cm-text")}>
          {meterCaption(scale, profile?.[scale], hints?.[scale])}
        </span>
      </div>
      <BandMeter scale={scale} layout="labelled" label={SCALE_LABEL[scale]} value={profile?.[scale]} hint={hints?.[scale]}
        onChange={band => write(bandAction(scale, band, "dj"))} className="mt-1 w-full" />
    </div>
  );

  return (
    <GlassPanel className="min-w-0 space-y-3 p-3">
      <SectionHeader className="mb-0" right={<GlossaryLink id="energy" />}>Αξιολόγηση track</SectionHeader>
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

/** Voice, floor risk, the track's vocabularies and tags (`children`, which the inspector owns), the personal notes and
 *  the older fields, in a card of their own under the rating card: the order of «Χαρακτηρισμός tracks»' own column. */
export function DjOptionalPanel({ detail, children }: { detail: SoundCloudTrackDetail; children?: ReactNode }) {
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
      {children && (
        <div data-track-tags>
          <span className={CAPTION}>Tags και λεξιλόγια</span>
          <div className="mt-1.5">{children}</div>
        </div>
      )}
      <TrackNotes track={track} notes={notes} onChange={setNotes} plain
        onBlur={() => { if (notes !== storedNotes) write({ patch: { notes: notes || null }, label: "σημειώσεις", optimistic: false }); }} />
      <OldProfileFields profile={profile} onWrite={write} />
    </GlassPanel>
  );
}

/** The sub-genre picker, in the track card beside its buttons (the owner, 2026-12-05; in the rating panel before). Its
 *  caption line is 24 px tall, the height of the small buttons that stand on that line in the next column. */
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
    <div data-track-facts className="min-w-0 [&_label>div:first-child]:h-6">
      <ProfileSelect
        label="Υποείδος"
        value={substyle}
        options={substyleOptions}
        info={substyleInfo}
        icons={SUBSTYLE_ICON}
        placeholder={artistSubstyle ? `${valueLabel(artistSubstyle)} · από καλλιτέχνη` : undefined}
        onChange={v => { if (v !== substyle) write({ patch: { psy_substyle: v }, label: `υποείδος ${valueLabel(v)}`, optimistic: false }); }}
      />
    </div>
  );
}
