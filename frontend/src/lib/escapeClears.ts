/** The search fields Escape empties before it closes what they stand in: the command palette's and the pickers'
 *  (cmdk), a `type="search"` input and the app's `SearchField`. A plain text field is not one: Escape in a rename
 *  dialog still closes it. */
export const SEARCH_FIELDS = 'input[cmdk-input], input[type="search"], [data-slot="search-field"] input';

type Field = { value: string; disabled?: boolean; readOnly?: boolean; matches(selector: string): boolean; dispatchEvent(event: Event): boolean };

function searchField(target: unknown): Field | null {
  const field = target as Partial<Field> | null;
  if (!field || typeof field.matches !== "function" || typeof field.value !== "string" || typeof field.dispatchEvent !== "function") return null;
  return field.matches(SEARCH_FIELDS) ? field as Field : null;
}

/**
 * Escape in a search field that holds text empties the field and keeps its dialog or popover open; the next Escape
 * closes it (the owner, 2026-12-04). Called from the shared dialog and popover contents' `onEscapeKeyDown`; true when
 * it emptied a field. The text goes through the element's own setter and an input event, so a controlled field's
 * state follows it.
 */
export function clearSearchOnEscape(event: Pick<KeyboardEvent, "target" | "preventDefault">): boolean {
  const field = searchField(event.target);
  if (!field || field.value === "" || field.disabled || field.readOnly) return false;
  event.preventDefault();
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
  if (set) set.call(field, ""); else field.value = "";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}
