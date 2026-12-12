import type { Ref } from "react";
import { ListMusic } from "../lib/icons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export type SetsState = "loading" | "ready" | "failed";

/** What the set select says with no set to show, by the state of the list. */
export function setsPlaceholder(state: SetsState): string {
  return state === "loading" ? "Φόρτωση…" : state === "failed" ? "Τα sets δεν φορτώθηκαν" : "Χωρίς sets";
}

export function SetSelectItems({ sets }: { sets: readonly { id: number; title: string }[] }) {
  return sets.map(set => (
    <SelectItem key={set.id} value={String(set.id)} leading={<ListMusic aria-hidden className="size-3.5 text-cm-muted" />}>
      {set.title}
    </SelectItem>
  ));
}

/**
 * Picking a set at the head of the Library's set column makes it the active one.
 */
export default function SetSelect({ sets, value, onChange, ariaLabel, triggerClassName, triggerRef, placeholder = "Χωρίς sets" }: {
  sets: readonly { id: number; title: string }[];
  value: number | null;
  onChange(id: number): void;
  ariaLabel?: string;
  triggerClassName?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  /** What the trigger says with no set: «Χωρίς sets», or the Library's «Φόρτωση…» / «Τα sets δεν φορτώθηκαν» until its list is read. */
  placeholder?: string;
}) {
  return (
    <Select value={value !== null ? String(value) : ""} disabled={sets.length === 0} onValueChange={next => onChange(Number(next))}>
      <SelectTrigger ref={triggerRef} aria-label={ariaLabel} className={triggerClassName}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SetSelectItems sets={sets} />
      </SelectContent>
    </Select>
  );
}
