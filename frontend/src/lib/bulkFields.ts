// The DJ profile's bulk fields (the owner, 2026-12-10: "the standard fields/values are available for mass application"):
// one list for the selection's right-click «Μαζική επεξεργασία» submenu, which writes at once, and for the bulk bar's
// «Τιμή» menu, which adds to its draft. Every value is one the profile routes take (taste_profile.py's word lists; a
// band stores its band's value), so a write is never refused for its words. A bulk edit sets a value; it clears none.
import { AudioWaveform, CircleDot, Moon, Music2, Signpost, Spiral, SUBSTYLE_ICON, TriangleAlert, Zap, type AppIcon } from "./icons";
import { statusLabel, statusValues, valueLabel } from "./labels";
import type { MenuEntry } from "./menus/entries";
import { ROLE_LOOK, STATUS_LOOK } from "./roleLook";
import { BANDS, bandValue, FLOOR_RISK_LABEL, ROLE_LABEL, ROLE_VALUES, VOICE_LABEL, VOICE_VALUES, type BandScale } from "./tasteProfile";
import type { Profile } from "./types";

export type BulkFieldKey = "personal_status" | "psy_substyle" | "set_role" | "energy" | "darkness" | "melody" | "vocal_density" | "crowd_risk";
export type BulkPatch = Partial<Pick<Profile, BulkFieldKey>>;
export interface BulkOption { value: string | number; label: string; icon?: AppIcon }
export interface BulkField { key: BulkFieldKey; label: string; icon: AppIcon; options: BulkOption[] }

const capFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function bands(scale: BandScale): BulkOption[] {
  return BANDS[scale].map((band, i) => ({ value: bandValue(scale, i + 1), label: capFirst(band.name) }));
}

/** The fields, in the inspector's order: status, sub-genre, role, the three bands, then «Προαιρετικά»'s voice and risk. */
export function djBulkFields(substyles: readonly string[]): BulkField[] {
  return [
    {
      key: "personal_status", label: "Κατάσταση", icon: CircleDot,
      options: statusValues("dj").map(status => ({
        value: status, label: capFirst(statusLabel(status, "dj")), icon: STATUS_LOOK[status as keyof typeof STATUS_LOOK]?.icon,
      })),
    },
    { key: "psy_substyle", label: "Υποείδος", icon: Spiral, options: substyles.map(key => ({ value: key, label: valueLabel(key), icon: SUBSTYLE_ICON[key] })) },
    {
      key: "set_role", label: "Ρόλος στο set", icon: Signpost,
      options: ROLE_VALUES.map(role => ({ value: role, label: capFirst(ROLE_LABEL[role]), icon: ROLE_LOOK[role].icon as AppIcon })),
    },
    { key: "energy", label: "Ενέργεια", icon: Zap, options: bands("energy") },
    { key: "darkness", label: "Σκοτεινότητα", icon: Moon, options: bands("darkness") },
    { key: "melody", label: "Μελωδία", icon: Music2, options: bands("melody") },
    { key: "vocal_density", label: "Φωνή", icon: AudioWaveform, options: VOICE_VALUES.map(voice => ({ value: voice, label: capFirst(VOICE_LABEL[voice]) })) },
    { key: "crowd_risk", label: FLOOR_RISK_LABEL, icon: TriangleAlert, options: [{ value: "risky", label: "Ναι" }, { value: "ok", label: "Όχι" }] },
  ];
}

/** One field's value as words («Κατάσταση: Banger»), or null for a value the field does not offer. */
export function bulkValueText(fields: readonly BulkField[], key: BulkFieldKey, value: unknown): { field: BulkField; option: BulkOption } | null {
  const field = fields.find(f => f.key === key);
  const option = field?.options.find(o => o.value === value);
  return field && option ? { field, option } : null;
}

/** A draft's changes in the fields' order, as [field label, value label] pairs (the confirmation's and the chips' words). */
export function bulkPatchParts(fields: readonly BulkField[], patch: BulkPatch): [string, string][] {
  const out: [string, string][] = [];
  for (const field of fields) {
    const hit = bulkValueText(fields, field.key, patch[field.key]);
    if (hit) out.push([field.label, hit.option.label]);
  }
  return out;
}

/**
 * One submenu per field, each listing its values with their icons. Without `chosen` (the right-click menu) the
 * values are plain items; with it (the bar's draft) they are radios, the drafted one checked.
 */
export function bulkFieldEntries(fields: readonly BulkField[], pick: (field: BulkField, option: BulkOption) => void, chosen?: BulkPatch): MenuEntry[] {
  return fields.map((field): MenuEntry => ({
    type: "sub", icon: field.icon, label: field.label,
    entries: field.options.map((option): MenuEntry => chosen
      ? { type: "radio", icon: option.icon, label: option.label, checked: chosen[field.key] === option.value, onSelect: () => pick(field, option) }
      : { type: "item", icon: option.icon, label: option.label, onSelect: () => pick(field, option) }),
  }));
}
