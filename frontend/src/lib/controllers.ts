// Which controller is connected. The native shell names the DDJ-FLX4 in its status event and sends its bytes as their own
// event; a connected controller with no name is the Mixtrack Platinum FX (native/src-tauri/src/midi.rs holds the same ids).
import { useSyncExternalStore } from "react";
import { PAD_BANK_BUTTON, type PadBank } from "./padBank";

export type ControllerId = "mixtrack-platinum-fx" | "ddj-flx4";
export const MIXTRACK: ControllerId = "mixtrack-platinum-fx";
export const FLX4: ControllerId = "ddj-flx4";

/** `short` is what a narrow top bar shows; `short + rest` is the full name. */
export const CONTROLLER_NAME: Record<ControllerId, { short: string; rest: string }> = {
  "mixtrack-platinum-fx": { short: "Mixtrack", rest: " Platinum FX" },
  "ddj-flx4": { short: "DDJ-FLX4", rest: "" },
};
export const controllerFullName = (device: ControllerId): string => CONTROLLER_NAME[device].short + CONTROLLER_NAME[device].rest;

/** The DDJ-FLX4's pad-mode button for each pad bank (its four plain modes; the SHIFT modes do nothing in CrateMind). */
export const FLX4_PAD_BANK_BUTTON: Record<PadBank, string> = { cue: "HOT CUE", tag: "PAD FX1", jump: "BEAT JUMP", status: "SAMPLER" };
/** The printed button that chooses each bank on the given controller; with none connected, the Mixtrack's. */
export const padBankButtons = (device: ControllerId | null): Record<PadBank, string> => (device === FLX4 ? FLX4_PAD_BANK_BUTTON : PAD_BANK_BUTTON);

let device: ControllerId | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The connected controller, or null with none. Only the MIDI bridge sets it (from the shell's status event). */
export const getControllerDevice = (): ControllerId | null => device;
export function setControllerDevice(next: ControllerId | null) {
  if (device === next) return;
  device = next;
  listeners.forEach(listener => listener());
}
export const useControllerDevice = (): ControllerId | null => useSyncExternalStore(subscribe, getControllerDevice, getControllerDevice);
export const usePadBankButtons = (): Record<PadBank, string> => padBankButtons(useControllerDevice());
