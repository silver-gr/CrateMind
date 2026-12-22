import { visualsTakeArrows } from "./visuals";

/**
 * Shared guard for global single-key keyboard shortcuts (TaggingQueue rating keys,
 * Library J/K, MiniPlayer playback/seek and listening cues).
 *
 * Returns true when a shortcut must be SUPPRESSED because the user is:
 *  - typing in a native field (input / textarea / select / contenteditable), or
 *  - focused inside a Radix/shadcn surface — a *closed* SelectTrigger is
 *    role="combobox", an open menu/listbox, a Slider thumb (role="slider"),
 *    a Switch (role="switch"), a Tab (role="tab"), or a Dialog — or
 *  - a player cue control owns native keyboard activation, or
 *  - any Radix dialog, alert dialog, menu or listbox is currently open.
 *
 * Without this, focusing a Radix control and pressing a rating key (1-0 / W A X …)
 * would silently write profile metadata, and Space would toggle audio. Data-safety.
 */
const INTERACTIVE_SELECTOR = [
  'summary',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-player-cues]',
  '[data-milkdrop-list]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="slider"]',
  '[role="switch"]',
  '[role="tab"]',
  '[aria-haspopup="listbox"]',
  '[aria-haspopup="menu"]',
  '[aria-haspopup="dialog"]',
  '[contenteditable="true"]',
].join(",");

const OPEN_SURFACE_SELECTOR =
  '[data-state="open"][role="dialog"], [data-state="open"][role="alertdialog"], '
  + '[data-state="open"][role="menu"], [data-state="open"][role="listbox"]';
export function hasOpenSurface(): boolean {
  return typeof document !== "undefined" && !!document.querySelector(OPEN_SURFACE_SELECTOR);
}

export function openSurfaceCount(): number {
  return typeof document === "undefined" ? 0 : document.querySelectorAll(OPEN_SURFACE_SELECTOR).length;
}

/** Radix appends dialog, menu and listbox portals in stacking order. */
export function topOpenSurface(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const surfaces = document.querySelectorAll<HTMLElement>(OPEN_SURFACE_SELECTOR);
  return surfaces[surfaces.length - 1] ?? null;
}

export function prepShortcutSurface(target: EventTarget | null): HTMLElement | null {
  const el = target as HTMLElement | null;
  return el?.closest?.<HTMLElement>('[data-prep-dialog][data-state="open"]') ?? null;
}

export function isMilkdropListTarget(target: EventTarget | null): boolean {
  return !!(target as Element | null)?.closest?.("[data-milkdrop-list]");
}

export function isTypingTarget(target: EventTarget | null, ownSurface?: HTMLElement): boolean {
  const el = target as HTMLElement | null;
  if (el && el.tagName) {
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
    const control = el.closest?.(INTERACTIVE_SELECTOR);
    if (control && control !== ownSurface) return true;
  }
  return ownSurface ? topOpenSurface() !== ownSurface : hasOpenSurface();
}

/** Space and pad digits remain available after seeking, changing volume, or
 * clicking a closed cue control. Capture-phase preventDefault makes Space a
 * transport toggle here, including empty pads; Enter keeps native activation.
 * Arrows still belong to focused range/slider controls. */
export function suppressPlaybackShortcut(target: EventTarget | null, code: string): boolean {
  const el = target as HTMLElement | null;
  if (isMilkdropListTarget(target)) return true;
  // «Οπτικά» on MilkDrop: the arrows change the preset, never the deck's place.
  if (code.startsWith("Arrow") && visualsTakeArrows()) return true;
  // A radio group (vocabulary editor) owns roving focus and a resize separator steps its panel:
  // their arrows, Home and End must never seek the deck.
  if (/^Arrow|^(Home|End)$/.test(code) && typeof el?.closest === "function" && el.closest('[role="radiogroup"], [role="separator"]')) return true;
  // Space on the radio itself chooses the value.
  if (code === "Space" && typeof el?.closest === "function" && el.closest('[role="radiogroup"] [role="radio"]')) return true;
  // Space on a checkbox (facet value) toggles it, as on any ARIA checkbox.
  if (code === "Space" && typeof el?.closest === "function" && el.closest('[role="checkbox"]')) return true;
  // Step through measured parts or load the chosen one without starting or seeking the playing deck.
  if ((code === "Space" || code.startsWith("Arrow")) && el?.closest?.("[data-part-navigator]")) return true;
  // The mix strip takes the focus back after a hand-over unmounts a focused bracket: no seek, play or pause from there.
  if ((code === "Space" || code.startsWith("Arrow")) && el?.closest?.("[data-mix-strip]")) return true;
  // The set action buttons activate with Space just as the menu items did.
  if (code === "Space" && typeof el?.closest === "function" && el.closest("[data-set-split-actions] button")) return true;
  // Rating, map and table buttons with local Space activation must not also start the deck.
  if (code === "Space" && el?.closest?.("[data-local-space]")) return true;
  // Press-and-hold controls (pitch bend) own Space and Enter: holding must never toggle the transport.
  if ((code === "Space" || code === "Enter") && typeof el?.closest === "function" && el.closest("[data-hold-key]")) return true;
  // The prep window allows deck Space on its background while it is the top surface.
  if (code === "Space") {
    const prep = prepShortcutSurface(target);
    if (prep) return isTypingTarget(target, prep) || !!el?.closest('button, a[href], [role="button"], [role="slider"]');
  }
  if ((code === "Space" || cuePadIndex(code) !== null) && el?.tagName && typeof el.closest === "function") {
    if (hasOpenSurface()) return true;
    const tag = el.tagName;
    const explicitTransport = el.closest('[data-playback-shortcuts]');
    const isTransportRange = tag === "INPUT" && (el as HTMLInputElement).type === "range" && explicitTransport;
    if ((tag === "INPUT" && !isTransportRange) || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
    if (el.closest('form, summary, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"], [role="switch"], [role="tab"]')) return true;
    const cueButton = el.closest('[data-player-cues]') && el.closest('button');
    if (explicitTransport || cueButton) return false;
  }
  return isTypingTarget(target);
}
export function cuePadIndex(code: string): number | null {
  const match = /^(?:Digit|Numpad)([1-8])$/.exec(code);
  return match ? Number(match[1]) - 1 : null;
}
