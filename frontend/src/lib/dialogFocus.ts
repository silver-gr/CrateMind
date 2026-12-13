const CONTROL = 'button, a[href], input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
const MODAL = '[role="dialog"], [role="alertdialog"]';
const OPEN_MODAL = ':is([role="dialog"], [role="alertdialog"]):not([data-state="closed"])';
const TRANSIENT = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="menu"], [role="listbox"]';
const dialogOpeners = new WeakMap<Element, HTMLElement | null>();
let activation: { opener: HTMLElement } | null = null;

/** Keep click and menu activation through React's opening commit, including WebKit clicks that don't focus buttons. */
export function withDialogOpener<T>(opener: HTMLElement | null, action: () => T): T {
  if (opener?.isConnected) {
    const marked = { opener };
    activation = marked;
    setTimeout(() => { if (activation === marked) activation = null; }, 0);
  }
  return action();
}

export function installDialogActivation(doc: Document): void {
  doc.addEventListener("click", event => {
    const target = event.target as Element | null;
    if (target?.closest?.(TRANSIENT)) return;
    const control = target?.closest?.<HTMLElement>(CONTROL);
    withDialogOpener(control ?? null, () => {});
  }, true);
}

/** Capture before awaiting when a control's action may later need confirmation. */
export function captureDialogOpener(doc = typeof document === "undefined" ? undefined : document): HTMLElement | null {
  if (!doc) return null;
  let opener = activation?.opener.isConnected ? activation.opener : doc.activeElement;
  while (opener && opener !== doc.body) {
    const modal = opener.closest(MODAL);
    if (modal?.matches('[data-dialog-handoff], [data-state="closed"]')) {
      opener = dialogOpeners.get(modal) ?? null;
      continue;
    }
    return "focus" in opener && !opener.closest(TRANSIENT) ? opener as HTMLElement : null;
  }
  return null;
}

export function rememberDialogOpener(dialog: Element, opener: HTMLElement | null): void {
  dialogOpeners.set(dialog, opener);
}

export function restoreDialogOpener(opener: HTMLElement | null): boolean {
  if (!opener?.isConnected || opener.matches(":disabled") || opener.closest('[inert], [data-state="closed"][role="dialog"]')) return false;
  const active = opener.ownerDocument.activeElement;
  const modal = active?.closest(OPEN_MODAL);
  // When one window opens as another closes, the old window must not take focus away from the new one.
  if (modal && !modal.contains(opener)) return false;
  opener.focus({ preventScroll: true });
  return opener.ownerDocument.activeElement === opener;
}
