import { topOpenSurface } from "./keyboardGuard";
import { captureDialogOpener } from "./dialogFocus";
import type { PrepSource } from "./prepQueue";

const PREP_EVENT = "cm:prep";

type PrepRequest = { source: PrepSource; returnFocus: HTMLElement | null };

export function openPrep(source: PrepSource, returnFocus = captureDialogOpener()): void {
  window.dispatchEvent(new CustomEvent<PrepRequest>(PREP_EVENT, { detail: { source, returnFocus } }));
}

export function onPrepRequest(listener: (request: PrepRequest) => void): () => void {
  const receive = (event: Event) => listener((event as CustomEvent<PrepRequest>).detail);
  window.addEventListener(PREP_EVENT, receive);
  return () => window.removeEventListener(PREP_EVENT, receive);
}

export function restorePrepFocus(target: HTMLElement | null): void {
  const surface = topOpenSurface();
  if (target?.isConnected && (!surface || surface.contains(target))) {
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return;
  }
  (surface ?? document.querySelector("main"))?.focus({ preventScroll: true });
}
