import { ListMusic, Plus } from "../lib/icons";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "./ui/select";

export type SetsState = "loading" | "ready" | "failed";

/** What the set select says with no set to show, by the state of the list. */
export function setsPlaceholder(state: SetsState): string {
  return state === "loading" ? "Φόρτωση…" : state === "failed" ? "Τα sets δεν φορτώθηκαν" : "Χωρίς sets";
}

/** The value of the list's first entry, «Νέο set»: it opens the new set dialog and never becomes the chosen value. */
export const NEW_SET_VALUE = "new";

/** The list's entries: «Νέο set» first, a line across the whole list, then every set, each with the set icon. */
export function SetSelectItems({ sets }: { sets: readonly { id: number; title: string }[] }) {
  return (
    <>
      <SelectItem value={NEW_SET_VALUE} leading={<Plus aria-hidden className="size-3.5 text-cm-muted" />}>Νέο set</SelectItem>
      {sets.length > 0 && <SelectSeparator className="-mx-1.5" />}
      {sets.map(set => (
        <SelectItem key={set.id} value={String(set.id)} leading={<ListMusic aria-hidden className="size-3.5 text-cm-muted" />}>
          {set.title}
        </SelectItem>
      ))}
    </>
  );
}

/**
 * The active set's select at the head of the Library's set column: picking a set makes it the
 * active one; «Νέο set» asks for a new set and leaves the shown set as it is (the controlled value does not change).
 */
export default function SetSelect({ sets, value, onChange, onNew, ariaLabel, triggerClassName, placeholder = "Χωρίς sets" }: {
  sets: readonly { id: number; title: string }[];
  value: number | null;
  onChange(id: number): void;
  onNew(): void;
  ariaLabel?: string;
  triggerClassName?: string;
  /** What the trigger says with no set: «Χωρίς sets», or the Library's «Φόρτωση…» / «Τα sets δεν φορτώθηκαν» until its list is read. */
  placeholder?: string;
}) {
  return (
    <Select value={value !== null ? String(value) : ""}
      onValueChange={next => { if (next === NEW_SET_VALUE) onNew(); else onChange(Number(next)); }}>
      <SelectTrigger aria-label={ariaLabel} className={triggerClassName}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SetSelectItems sets={sets} />
      </SelectContent>
    </Select>
  );
}
