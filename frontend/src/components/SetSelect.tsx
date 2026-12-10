import { ListMusic, Plus } from "../lib/icons";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "./ui/select";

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
 * The active set's select, in the Library's tools bar and at the head of its «Sets» tab: picking a set makes it the
 * active one; «Νέο set» asks for a new set and leaves the shown set as it is (the controlled value does not change).
 */
export default function SetSelect({ sets, value, onChange, onNew, id, ariaLabel, triggerClassName, placeholder = "Χωρίς sets" }: {
  sets: readonly { id: number; title: string }[];
  value: number | null;
  onChange(id: number): void;
  onNew(): void;
  id?: string;
  ariaLabel?: string;
  triggerClassName?: string;
  /** What the trigger says with no set: «Χωρίς sets», or the Library's «Φόρτωση…» / «Τα sets δεν φορτώθηκαν» until its list is read. */
  placeholder?: string;
}) {
  return (
    <Select value={value !== null ? String(value) : ""}
      onValueChange={next => { if (next === NEW_SET_VALUE) onNew(); else onChange(Number(next)); }}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={triggerClassName}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SetSelectItems sets={sets} />
      </SelectContent>
    </Select>
  );
}
