// What the pad grid does per deck: hot cues (default), the tag bank (Auto Loop button), the jump bank (Fader Cuts button)
// or the status bank (Sampler button). The controller and the on-screen switch both write here.
import { useSyncExternalStore } from "react";
import type { DeckId } from "./player";

export type PadBank = "cue" | "tag" | "jump" | "status";
/** The value reported to the controller (numbers only in the snapshot; native/src-tauri/src/midi.rs reads it). */
export const PAD_BANK_CODE: Record<PadBank, number> = { cue: 0, tag: 1, status: 2, jump: 3 };
/** The banks in the order of the controller's four pad-mode buttons. */
export const PAD_BANKS: readonly PadBank[] = ["cue", "tag", "jump", "status"];
/** Each bank's name on screen, and the controller button that chooses it. */
export const PAD_BANK_LABEL: Record<PadBank, string> = { cue: "Cue", tag: "Βαθμολόγηση", jump: "Άλματα", status: "Κατάσταση" };
export const PAD_BANK_BUTTON: Record<PadBank, string> = { cue: "CUE", tag: "AUTO LOOP", jump: "FADER CUTS", status: "SAMPLE" };

const banks: Record<DeckId, PadBank> = { A: "cue", B: "cue" };
let shift = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const getPadBank = (deck: DeckId): PadBank => banks[deck];
export const setPadBank = (deck: DeckId, bank: PadBank) => { if (banks[deck] !== bank) { banks[deck] = bank; notify(); } };
export const resetPadBanks = () => { if (banks.A !== "cue" || banks.B !== "cue" || shift) { banks.A = "cue"; banks.B = "cue"; shift = false; notify(); } };
/** The controller's Shift is held: the pads (and their lights) show their Shift layer. */
export const getPadShift = (): boolean => shift;
export const setPadShift = (held: boolean) => { if (shift !== held) { shift = held; notify(); } };

/** The deck's bank; the cue bank for pads that belong to no deck. */
export function usePadBank(deck: DeckId | undefined): PadBank {
  const read = () => (deck ? banks[deck] : "cue");
  return useSyncExternalStore(subscribe, read, read);
}
export const usePadShift = (): boolean => useSyncExternalStore(subscribe, getPadShift, getPadShift);
