import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { statusAction, writeRating } from "../lib/fastRating";
import { SUBSTYLE_ICON } from "../lib/icons";
import { statusValues, valueLabel } from "../lib/labels";
import { bandAction, roleAction, type TagKeyAction } from "../lib/tagKeys";
import {
  FLOOR_RISK_VALUES, GROUP_LABEL, OLD_ROLE_MEANING, ROLE_FIELD_MEANING, ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, SCALE_MEANING,
  STATUS_FIELD_MEANING, STATUS_MEANING, VOICE_VALUES, oldRoleText, roleParts, type BandScale,
} from "../lib/tasteProfile";
import type { Profile, SoundCloudTrackDetail } from "../lib/types";
import { GlossaryLink } from "./GlossaryLink";
import { OldProfileFields } from "./OldProfileFields";
import { ProfileSelect } from "./ProfileSelect";
import { RatingCaption } from "./RatingCaption";
import { FloorRiskSwitch, VoiceChips } from "./TasteOptional";
import { TrackNotes } from "./TrackNotes";
import { BandMeter, meterCaption } from "./ui/BandMeter";
import { usePref } from "../lib/prefs";
import { useRatingHints } from "../lib/ratingHints";
import { GlassPanel } from "./ui/GlassPanel";
import { SectionHeader } from "./ui/SectionHeader";
import { ChoicePill } from "./ui/ChoicePill";
import { capFirst, pillLabel } from "./ui/StatusBadge";
import { ROLE_LOOK, STATUS_LOOK } from "../lib/roleLook";
import { Tip } from "./ui/tooltip";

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
 * The DJ profile's rating card («Αξιολόγηση track»): status, role, sub-genre and the three band meters.
 */
export function DjRatingPanel({ detail, substyles, substyleInfo }: {
  detail: SoundCloudTrackDetail;
  substyles: string[];
  substyleInfo?: Record<string, { bpm: string; description: string }>;
}) {
  const profile = detail.profile;
  const write = useRatingWrite(detail);
  const status = profile?.personal_status;
  const roles = roleParts(profile?.set_role);
  const oldRole = oldRoleText(profile?.set_role);
  const substyle = profile?.psy_substyle ?? "";
  const substyleOptions = substyle && !substyles.includes(substyle) ? [substyle, ...substyles] : substyles;
  const artistSubstyle = detail.track.artist_substyle;
  const [hintsOn] = usePref("ratingHints");
  const hints = useRatingHints(detail.track.id, hintsOn)?.hints;

  const meter = (scale: BandScale) => (
    <div key={scale} className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <RatingCaption label={SCALE_LABEL[scale]} help={SCALE_MEANING[scale]} />
        <span className={cn("min-w-0 text-right text-xs text-balance", profile?.[scale] == null && hints?.[scale] ? "text-cm-faint" : "text-cm-text")}>
          {meterCaption(scale, profile?.[scale], hints?.[scale])}
        </span>
      </div>
      <BandMeter scale={scale} layout="labelled" label={SCALE_LABEL[scale]} value={profile?.[scale]} hint={hints?.[scale]}
        onChange={band => write(bandAction(scale, band, "dj"))} className="mt-1 w-full" />
    </div>
  );

  return (
    <GlassPanel className="min-w-0 space-y-3 p-3">
      <SectionHeader className="mb-1" right={<GlossaryLink id="energy" />}>Αξιολόγηση track</SectionHeader>
      <div>
        <RatingCaption label="Κατάσταση" help={STATUS_FIELD_MEANING} />
        <div role="group" aria-label="Κατάσταση" className="mt-1.5 flex flex-wrap justify-center gap-1.5">
          {statusValues("dj").map(s => (
            <ChoicePill key={s} {...STATUS_LOOK[s]} pressed={status === s}
              title={STATUS_MEANING[s]} onClick={() => write(statusAction(status === s ? "unknown" : s, "dj"))}>
              {pillLabel(s, "dj")}
            </ChoicePill>
          ))}
        </div>
      </div>
      <div>
        <RatingCaption label="Ρόλος στο set" help={ROLE_FIELD_MEANING} />
        <div role="group" aria-label="Ρόλος στο set" className="mt-1.5 flex flex-wrap justify-center gap-1.5">
          {ROLE_VALUES.map(code => (
            <ChoicePill key={code} {...ROLE_LOOK[code]} className="w-[98px] justify-center" pressed={roles.includes(code)}
              title={ROLE_MEANING[code]} onClick={() => write(rolePress(profile?.set_role, code))}>
              {capFirst(ROLE_LABEL[code])}
            </ChoicePill>
          ))}
        </div>
        {oldRole && (
          <Tip text={OLD_ROLE_MEANING}>
            <p className="mt-1.5 text-2xs text-cm-faint">Παλιός ρόλος: {oldRole}</p>
          </Tip>
        )}
      </div>
      <ProfileSelect
        label="Υποείδος"
        value={substyle}
        options={substyleOptions}
        info={substyleInfo}
        icons={SUBSTYLE_ICON}
        placeholder={artistSubstyle ? `${valueLabel(artistSubstyle)} · από καλλιτέχνη` : undefined}
        onChange={v => { if (v !== substyle) write({ patch: { psy_substyle: v }, label: `υποείδος ${valueLabel(v)}`, optimistic: false }); }}
      />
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
      <SectionHeader className="mb-1">{GROUP_LABEL.optional}</SectionHeader>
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
