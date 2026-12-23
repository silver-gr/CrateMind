/** The words of «Μία οθόνη»: one that acts, one that opens a menu, plain text and key caps, all of a whole-pixel width. */
import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode, type RefObject } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Kbd, shortcutKeys } from "../../components/ui/KeyboardHint";
import { cn } from "../../lib/cn";
import { withDialogOpener } from "../../lib/dialogFocus";
import { topOpenSurface } from "../../lib/keyboardGuard";
import type { MenuEntry, MenuSource } from "../../lib/menus/entries";
import { isMacPlatform } from "../../lib/settingsWindow";

/** Text is never a whole number of pixels wide, and everything after it in its row would stand on a fraction. */
function roundUp(box: HTMLElement): void {
  box.style.width = "";
  const { width } = box.getBoundingClientRect();
  if (width % 1) box.style.width = `${Math.ceil(width)}px`;
}

/** `text`: whatever changes the width. */
export function useWholeWidth(ref: RefObject<HTMLElement | null>, text: string): void {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    roundUp(box);
    // The measure itself may be what asked for the font (Greek and Latin are two files).
    if (document.fonts?.status !== "loading") return;
    let live = true;
    void document.fonts.ready.then(() => { if (live) roundUp(box); });
    return () => { live = false; };
  }, [ref, text]);
}

export function Fit({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useWholeWidth(ref, `${text} ${className}`);
  return <span ref={ref} className={cn("inline-block shrink-0 whitespace-nowrap", className)}>{text}</span>;
}

/** `text`: the words of `children`, for the width. `why`: the reason a word that is off is off. */
export function Word({ children, text, on, act, small, keys, why, title, className, ...button }: {
  children: ReactNode; text: string; on?: boolean; act?: boolean; small?: boolean; keys?: string; why?: string;
} & ComponentProps<"button">) {
  const words = useRef<HTMLSpanElement>(null);
  useWholeWidth(words, `${text} ${small}`);
  return (
    <button type="button" {...button} title={(button.disabled && why) || title}
      className={cn("inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-ui whitespace-nowrap text-cm-muted outline-none",
        "enabled:hover:bg-(--cm-hover) enabled:hover:text-cm-text data-[state=open]:bg-(--cm-hover) data-[state=open]:text-cm-text",
        "focus-visible:ring-2 focus-visible:ring-(--cm-focus) disabled:cursor-default disabled:text-cm-faint disabled:opacity-55",
        small && "h-6 text-xs", on && "bg-(--cm-selected) text-cm-text enabled:hover:bg-(--cm-selected)", act && "text-cm-cyan enabled:hover:text-cm-cyan", className)}>
      {/* A button centres its text, by a fraction in a box that was rounded up. */}
      <span ref={words} className="shrink-0 text-left">{children}</span>
      {keys && <KeyHint combo={keys} />}
    </button>
  );
}

/** Every entry, those of subs and rows too, with its action inside `run`. */
function wrapped(entries: MenuEntry[], run: (action: () => void) => void): MenuEntry[] {
  return entries.map(entry => {
    if (entry.type === "sub") return { ...entry, entries: wrapped(entry.entries, run) };
    if (entry.type === "row") return { ...entry, buttons: entry.buttons.map(button => ({ ...button, onSelect: () => run(() => button.onSelect()) })) };
    return "onSelect" in entry ? { ...entry, onSelect: () => run(() => entry.onSelect()) } : entry;
  });
}

/** In the open menu only, so a closed one never builds its entries; while it fades out it keeps what it showed. */
function Entries({ open, entries }: { open: boolean; entries: () => MenuEntry[] }) {
  const shown = useRef<MenuEntry[]>([]);
  if (open) shown.current = entries();
  return <DropdownMenuEntries entries={shown.current} />;
}

const MENU = '[data-radix-popper-content-wrapper] > [role="menu"]';

/** A menu is as wide as its widest entry. What stands at the right end of an entry is rounded first, since the menu makes room for it;
 *  the buttons of a row share what the menu has, and the last one takes the rest. */
function roundMenus(): void {
  const all = (inside: string) => [...document.querySelectorAll<HTMLElement>(MENU + inside)];
  all(' [data-slot^="context-menu-"]').forEach(roundUp);
  all("").forEach(roundUp);
  const shares = all(' span:not(:last-child):has(> [role="menuitem"])');
  shares.forEach(share => { share.style.flex = ""; });
  const widths = shares.map(share => share.getBoundingClientRect().width);
  shares.forEach((share, at) => { share.style.flex = `0 0 ${Math.floor(widths[at])}px`; });
}

/** Subs stand beside their menu in <body> and come later, one by one. */
function useWholeMenus(open: boolean): void {
  useLayoutEffect(() => { if (open) roundMenus(); });
  useLayoutEffect(() => {
    if (!open) return;
    const added = new MutationObserver(roundMenus);
    added.observe(document.body, { childList: true });
    return () => added.disconnect();
  }, [open]);
}

/** The same for a right-click menu: what `ActionContextMenu` takes. */
export function useWholeMenu<T>(menu: MenuSource<T>): MenuSource<T>;
export function useWholeMenu<T>(menu: MenuSource<T> | undefined): MenuSource<T> | undefined;
export function useWholeMenu<T>(menu: MenuSource<T> | undefined): MenuSource<T> | undefined {
  const [open, setOpen] = useState(false);
  useWholeMenus(open);
  return useMemo(() => menu && { ...menu, onOpenChange(next, target) { setOpen(next); menu.onOpenChange?.(next, target); } }, [menu]);
}

/**
 * One button that opens a menu. While it is open the menu holds the keys, as every menu of the app; and with the focus on its button,
 * which must say `aria-haspopup`, they would stay held. So after a pointer the focus goes to `back`, and a window an entry opens gives
 * it back there too, or to the main box. After a key it returns to the button.
 */
export function WordMenu({ entries, onOpenChange, children, back }: {
  entries: () => MenuEntry[];
  /** For a menu that reads something as it opens. */
  onOpenChange?(open: boolean): void;
  children: ReactElement<{ disabled?: boolean }>;
  back?: () => HTMLElement | null;
}) {
  const [open, setOpen] = useState(false);
  const byKey = useRef(false);
  const word = useRef<HTMLButtonElement>(null);
  useWholeMenus(open);
  // The inner opener wins over the one the shared menu gives.
  const run = (action: () => void) =>
    withDialogOpener(byKey.current ? null : back?.() ?? document.querySelector<HTMLElement>("[data-one-main]"), action);
  return (
    <DropdownMenu open={open} onOpenChange={next => { setOpen(next); onOpenChange?.(next); }}>
      <DropdownMenuTrigger ref={word} asChild disabled={children.props.disabled}
        onPointerDown={() => { byKey.current = false; }} onKeyDown={() => { byKey.current = true; }}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={event => {
        // A window or a pop-up that an entry opened has the focus for itself.
        const opened = [topOpenSurface(), document.querySelector("[data-one-pop]")].some(box => box && !box.contains(word.current));
        if (byKey.current && !opened) return;
        event.preventDefault();
        if (!opened) back?.()?.focus({ preventScroll: true });
      }}>
        <Entries open={open} entries={() => wrapped(entries(), run)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const PC_KEYS: Record<string, string> = { "⌘": "Ctrl", "⌥": "Alt", "⇧": "Shift" };

function Cap({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useWholeWidth(ref, name);
  return <span ref={ref} className="inline-flex min-w-4.5 shrink-0"><Kbd className="h-4.5 min-w-0 flex-1 rounded-[4px] px-1 py-0">{name}</Kbd></span>;
}

/** `combo` as on a Mac: «⌘K», «⇧S». */
export function KeyHint({ combo }: { combo: string }) {
  const mac = isMacPlatform();
  return (
    <span data-keys={combo} className="inline-flex shrink-0 items-center gap-1">
      {shortcutKeys(combo).map((key, at) => <Cap key={at} name={mac ? key : PC_KEYS[key] ?? key} />)}
    </span>
  );
}
