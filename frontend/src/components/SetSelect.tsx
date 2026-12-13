import { useImperativeHandle, useRef, type Ref } from "react";
import { ListMusic, ListPlus } from "../lib/icons";
import { withDialogOpener } from "../lib/dialogFocus";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "./ui/select";

export type SetsState = "loading" | "ready" | "failed";

/** What the set select says with no set to show, by the state of the list. */
export function setsPlaceholder(state: SetsState): string {
  return state === "loading" ? "Φόρτωση…" : state === "failed" ? "Τα sets δεν φορτώθηκαν" : "Χωρίς sets";
}

const NEW_SET_VALUE = "new";

export function SetSelectItems({ sets, offerNew = false }: {
  sets: readonly { id: number; title: string }[];
  offerNew?: boolean;
}) {
  return (
    <>
      {offerNew && (
        <SelectItem value={NEW_SET_VALUE} leading={<ListPlus aria-hidden className="size-3.5 text-cm-muted" />}>Νέο set</SelectItem>
      )}
      {offerNew && sets.length > 0 && <SelectSeparator className="-mx-1.5" />}
      {sets.map(set => (
        <SelectItem key={set.id} value={String(set.id)} leading={<ListMusic aria-hidden className="size-3.5 text-cm-muted" />}>
          {set.title}
        </SelectItem>
      ))}
    </>
  );
}

/**
 * Picking a set at the head of the Library's set column makes it the active one.
 */
export default function SetSelect({ sets, value, onChange, onNew, ariaLabel, triggerClassName, triggerRef, placeholder = "Χωρίς sets" }: {
  sets: readonly { id: number; title: string }[];
  value: number | null;
  onChange(id: number): void;
  onNew?(): void;
  ariaLabel?: string;
  triggerClassName?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  /** What the trigger says with no set: «Χωρίς sets», or the Library's «Φόρτωση…» / «Τα sets δεν φορτώθηκαν» until its list is read. */
  placeholder?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(triggerRef, () => trigger.current!, []);
  return (
    <Select value={value !== null ? String(value) : ""} disabled={!onNew && sets.length === 0}
      onValueChange={next => {
        if (next === NEW_SET_VALUE) { if (onNew) withDialogOpener(trigger.current, onNew); }
        else onChange(Number(next));
      }}>
      <SelectTrigger ref={trigger} aria-label={ariaLabel} className={triggerClassName}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SetSelectItems sets={sets} offerNew={!!onNew} />
      </SelectContent>
    </Select>
  );
}
