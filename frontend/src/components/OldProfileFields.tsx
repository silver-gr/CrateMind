import { OLD_FIELDS_NOTE, OLD_FIELDS_TITLE, clearOldField, oldProfileFields } from "../lib/oldProfileFields";
import type { TagKeyAction } from "../lib/tagKeys";
import type { Profile } from "../lib/types";
import { Button } from "./ui/button";

/**
 * «Παλιά πεδία»: a track's values in fields the DJ profile no longer asks for (lib/oldProfileFields.ts), read-only.
 * A value that still changes a result says so and has «Καθάρισμα», which empties that one field through `onWrite`
 * (the editor's own write path), so nothing scores that the DJ cannot change. Renders nothing for a track without any.
 */
export function OldProfileFields({ profile, onWrite }: {
  profile: Partial<Profile> | null | undefined;
  onWrite: (action: TagKeyAction) => void;
}) {
  const fields = oldProfileFields(profile);
  if (fields.length === 0) return null;
  return (
    <div data-old-fields>
      <h3 className="micro-label text-cm-faint">{OLD_FIELDS_TITLE}</h3>
      <p className="mt-1 text-[11px] leading-snug text-cm-faint">{OLD_FIELDS_NOTE}</p>
      <ul className="mt-2 divide-y divide-cm-border rounded-lg border border-cm-border">
        {fields.map(field => (
          <li key={field.key} className="flex items-center gap-3 px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="micro-caption text-cm-faint">{field.label}</span>
                <span className="min-w-0 text-right text-xs text-cm-text wrap-anywhere">{field.value}</span>
              </div>
              {field.counts && <p className="mt-0.5 text-[11px] leading-snug text-cm-faint">{field.counts}</p>}
            </div>
            {field.counts && (
              <Button type="button" size="xs" variant="outline" aria-label={`Καθάρισμα: ${field.label}`}
                onClick={() => onWrite(clearOldField(field))}>
                Καθάρισμα
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
