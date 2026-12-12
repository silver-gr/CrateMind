// The DJ sections of the Library's «Φίλτρα» tab (the owner, 2026-12-02): the taste profile's controls as they look where
// a track is rated, but each press filters instead of rating, and several values of one field can be lit together.
import { statusValues } from "../lib/labels";
import { ROLE_LOOK, STATUS_LOOK, VOICE_TONE } from "../lib/roleLook";
import {
  bandsFromQuery, cycleKey, fieldValues, keyMarks, keysMatchingAll, riskyActive, toggleBand, toggleRisky, toggleValue,
} from "../lib/tasteFilters";
import {
  BANDS, bandCount, FLOOR_RISK_LABEL, FLOOR_RISK_MEANING, ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, STATUS_MEANING, VOICE_LABEL, VOICE_MEANING,
  VOICE_VALUES, type BandScale,
} from "../lib/tasteProfile";
import { cn } from "../lib/cn";
import { fillColor } from "./ui/BandMeter";
import { ChoicePill } from "./ui/ChoicePill";
import { KeyWheel } from "./ui/KeyWheel";
import { SmartChip } from "./ui/SmartChip";
import { capFirst, pillLabel } from "./ui/StatusBadge";
import { Tip } from "./ui/tooltip";

type Props = { draft: string; onApply(next: string): void };
const ROW = "flex flex-wrap gap-1.5 px-1 pb-1";

export function StatusFilter({ draft, onApply }: Props) {
  const lit = fieldValues(draft, "status", true);
  const order = statusValues("dj");
  return (
    <div role="group" aria-label="Κατάσταση" className={ROW}>
      {order.map(s => (
        <ChoicePill key={s} {...STATUS_LOOK[s]} pressed={lit.includes(s)} title={STATUS_MEANING[s]}
          onClick={() => onApply(toggleValue(draft, "status", s, order, true))}>
          {pillLabel(s, "dj")}
        </ChoicePill>
      ))}
    </div>
  );
}

/** A scale's bands as buttons: the rating meter's pills with their names, each one on or off by itself. */
export function BandFilter({ scale, label, draft, onApply }: Props & { scale: BandScale; label: string }) {
  const lit = bandsFromQuery(draft, scale);
  const count = bandCount(scale);
  return (
    <div role="group" aria-label={label} className="flex items-start gap-1 px-1 pb-1">
      {BANDS[scale].map((band, i) => {
        const on = lit.includes(i + 1);
        return (
          <Tip key={band.name} text={`${band.name}: ${band.meaning}`}>
            <button type="button" aria-label={`${label}: ${band.name}`} aria-pressed={on} onClick={() => onApply(toggleBand(draft, scale, i + 1))}
              className="min-w-0 flex-1 cursor-pointer rounded-sm pt-1 hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan">
              <span className="block h-2 w-full rounded-full transition-colors" style={{ background: on ? fillColor(scale, i, count) : "var(--cm-track)" }} />
              <span className={cn("mt-1 block text-center text-2xs leading-tight wrap-anywhere", on ? "font-semibold text-cm-text" : "text-cm-faint")}>{band.name}</span>
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

export function RoleFilter({ draft, onApply }: Props) {
  const lit = fieldValues(draft, "role");
  return (
    <div role="group" aria-label="Ρόλος στο set" className={ROW}>
      {ROLE_VALUES.map(code => (
        <ChoicePill key={code} {...ROLE_LOOK[code]} pressed={lit.includes(code)} title={ROLE_MEANING[code]}
          onClick={() => onApply(toggleValue(draft, "role", code, ROLE_VALUES))}>
          {capFirst(ROLE_LABEL[code])}
        </ChoicePill>
      ))}
    </div>
  );
}

export function VoiceRiskFilter({ draft, onApply }: Props) {
  const lit = fieldValues(draft, "vocal");
  return (
    <div role="group" aria-label="Φωνή και ρίσκο" className={ROW}>
      {VOICE_VALUES.map(voice => (
        <SmartChip key={voice} tone={VOICE_TONE[voice]} active={lit.includes(voice)} title={VOICE_MEANING[voice]}
          onClick={() => onApply(toggleValue(draft, "vocal", voice, VOICE_VALUES))}>
          {VOICE_LABEL[voice]}
        </SmartChip>
      ))}
      <SmartChip tone="rose" active={riskyActive(draft)} title={FLOOR_RISK_MEANING} onClick={() => onApply(toggleRisky(draft))}>
        {FLOOR_RISK_LABEL}
      </SmartChip>
    </div>
  );
}

/** The Camelot wheel as a filter: a press wants a key, a second keeps it out, a third lets it go. The keys that mix with
 *  every wanted key carry the dashed line. */
export function KeyFilter({ draft, onApply }: Props) {
  const marks = keyMarks(draft);
  const wanted = Object.values(marks).filter(mark => mark === "in").length;
  const out = Object.values(marks).filter(mark => mark === "out").length;
  const toned = keysMatchingAll(marks);
  return (
    <div className="px-1 pb-1">
      <KeyWheel size={236} className="mx-auto h-auto" marks={marks} toned={toned} onSelect={code => onApply(cycleKey(draft, code))} />
      <p className="mt-1.5 text-center text-2xs leading-4 text-cm-faint">
        {wanted + out === 0
          ? "Ένα πάτημα θέλει το key, δεύτερο το αφήνει εκτός, τρίτο το ελευθερώνει."
          : [wanted > 0 ? `${wanted} μέσα` : null, out > 0 ? `${out} εκτός` : null, toned.size > 0 ? "διακεκομμένη γραμμή: ταιριάζει με όλα όσα θέλεις" : null].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}
