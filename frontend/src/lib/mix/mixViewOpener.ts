import { useSyncExternalStore } from "react";

type MixViewOpener = { toggle: () => void; open: boolean };

/** One registration owns the slot. Cleanup from an older registration cannot clear its replacement. */
function openerSlot<T>() {
  let current: { value: T } | null = null;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) listener(); };
  const read = () => current?.value ?? null;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };

  return {
    register(value: T): () => void {
      const owner = { value };
      current = owner;
      emit();
      return () => {
        if (current !== owner) return;
        current = null;
        emit();
      };
    },
    useValue: () => useSyncExternalStore(subscribe, read, read),
  };
}

const view = openerSlot<MixViewOpener>();
const editor = openerSlot<() => void>();

export const registerMixView = (toggle: () => void, open: boolean): (() => void) => view.register({ toggle, open });
export const registerMixEdit = editor.register;
export const useMixViewOpener = view.useValue;
export const useMixEdit = editor.useValue;
