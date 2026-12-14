import { useEffect, useRef, type Ref } from "react";
import { setsPlaceholder, type SetsState } from "../../lib/activeSet";
import { clearSearchOnEscape } from "../../lib/escapeClears";
import { ChevronDown } from "../../lib/icons";
import type { DJSet, SetSummary } from "../../lib/types";
import { ManageSetsList } from "../ManageSetsList";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface Props {
  sets: DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  title: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  pickerPending: boolean;
  onPickerAck(): void;
  onPick(set: SetSummary): void;
  onCreated(set: DJSet): void;
  onChanged(deleted: number[]): void;
  triggerRef: Ref<HTMLButtonElement>;
}

const SEARCH = 'input[type="search"]';

export default function SetPicker({
  sets, setsState, activeSetId, title, open, onOpenChange, pickerPending, onPickerAck, onPick, onCreated, onChanged, triggerRef,
}: Props) {
  const acknowledged = useRef(false);
  useEffect(() => {
    if (!pickerPending) {
      acknowledged.current = false;
      return;
    }
    // Strict Mode can replay the mount effect before the parent clears the request.
    if (acknowledged.current) return;
    acknowledged.current = true;
    if (!open) onOpenChange(true);
    onPickerAck();
  }, [pickerPending, open, onOpenChange, onPickerAck]);

  const activeTitle = activeSetId === null ? "" : title || sets.find(set => set.id === activeSetId)?.title;
  const label = activeTitle || setsPlaceholder(setsState);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button ref={triggerRef} type="button" size="sm" variant="outline" aria-label="Ενεργό set"
          data-set-picker-trigger className="w-full min-w-40 flex-1 justify-between text-sm font-semibold text-cm-text">
          <span className="min-w-0 truncate" title={label}>{label}</span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-cm-muted" />
        </Button>
      </PopoverTrigger>
      {open && (
        <PopoverContent align="start" data-set-picker-content aria-label="Ενεργό set"
          className="cm-dense flex max-h-[min(560px,var(--radix-popover-content-available-height))] w-[clamp(320px,var(--radix-popover-trigger-width),480px)] flex-col overflow-hidden p-0"
          onOpenAutoFocus={event => {
            const search = (event.target as HTMLElement).querySelector<HTMLInputElement>(SEARCH);
            if (!search) return;
            event.preventDefault();
            search.focus({ preventScroll: true });
          }}
          onContextMenu={event => {
            event.stopPropagation();
            if (!(event.target as Element).closest?.("input, textarea, [contenteditable=true]")) event.preventDefault();
          }}
          onPointerDown={event => { if (event.pointerType !== "mouse") event.stopPropagation(); }}
          onEscapeKeyDown={event => {
            const target = event.target as Element | null;
            if (target?.closest?.("[data-set-rename-field], form[data-set-picker-new]")) {
              // Radix sees Escape in capture, before the inline field can cancel.
              event.preventDefault();
              return;
            }
            const search = target?.closest?.("[data-set-picker-content]")?.querySelector<HTMLInputElement>(SEARCH);
            // The shared content handles Escape from the field itself. Also clear it after moving into the list.
            if (search && target !== search && clearSearchOnEscape({ target: search, preventDefault: () => event.preventDefault() })) search.focus();
          }}>
          <ManageSetsList mode="popover" openSetId={activeSetId} onCreated={onCreated} onChanged={onChanged}
            onPickSet={set => { onPick(set); onOpenChange(false); }} />
        </PopoverContent>
      )}
    </Popover>
  );
}
