/**
 * The pop-ups of «Μία οθόνη»: one host, one open at a time. A pop-up is a named group and not a dialog, so the key guard
 * (lib/keyboardGuard.ts) does not count it: Space, the pads and the controller go on while one is open. One's own list keys ask
 * `isPopOpen()` and rest.
 */
import { useEffect, useSyncExternalStore, type ComponentType, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "../../components/ui/popover";
import { Fit } from "./word";

export type PopAt = HTMLElement | { x: number; y: number };
export interface PopSpec {
  /** What an opener is told by: rows give their track's id with it. */
  id: string;
  at: PopAt;
  /** Inside its border. */
  w: number;
  title?: string;
  note?: ReactNode;
  /** Its name where there is no `title`. */
  label?: string;
  /** What takes the focus after a press of the pointer: the pane, so that ↵ means a row again and not the opener. */
  back?: () => HTMLElement | null;
  /** Reads its own stores, so an open pop-up stays live. */
  Body: ComponentType;
}

type Anchor = { current: { getBoundingClientRect(): DOMRect; contextElement?: HTMLElement } };
type OpenPop = PopSpec & { byKey: boolean; opener: HTMLElement | null; anchor: Anchor };

let open: OpenPop | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function put(next: OpenPop | null): void {
  if (next === open) return;
  open = next;
  listeners.forEach(listener => listener());
}

/** A row that scrolls out of the list takes its opener along: the last place it had stays. */
function anchorOf(at: PopAt): Anchor {
  if (!("nodeType" in at)) return { current: { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) } };
  let last = at.getBoundingClientRect();
  return { current: { contextElement: at, getBoundingClientRect: () => (at.isConnected ? last = at.getBoundingClientRect() : last) } };
}

/** The same id again closes it, another one takes its place. `byKey`: opened with a key, so the focus goes in. */
export function openPop(spec: PopSpec, byKey = false): void {
  if (open?.id === spec.id) { closePop(); return; }
  put({ ...spec, byKey, opener: "nodeType" in spec.at ? spec.at : null, anchor: anchorOf(spec.at) });
}
export const closePop = (): void => put(null);
export const isPopOpen = (): boolean => open !== null;
const openId = () => open?.id ?? null;
export const useOpenPop = (): string | null => useSyncExternalStore(subscribe, openId, openId);

/** What a word that opens a pop-up takes; `make` is asked at the press. No `aria-haspopup`: with the focus on such a button the
 *  key guard holds the keys. */
export function opens(id: string, make: () => Omit<PopSpec, "id" | "at">): { onClick(e: MouseEvent<HTMLElement>): void; "data-opens": string } {
  return { onClick: e => openPop({ ...make(), id, at: e.currentTarget }, e.detail === 0), "data-opens": id };
}

/** Mounted once, in `OneScreen`. */
export function PopHost({ look = "solid", vars }: { look?: "solid" | "glass"; vars?: CSSProperties }) {
  const pop = useSyncExternalStore(subscribe, () => open, () => open);
  useEffect(() => closePop, []);
  if (!pop) return null;
  const { id, w, title, note, label, back, Body, byKey, opener, anchor } = pop;
  return (
    <Popover key={id} open onOpenChange={next => { if (!next && open === pop) closePop(); }}>
      <PopoverAnchor virtualRef={anchor} />
      {/* The global scrollbar would take width from what stands inside. No animation, so no transform is left behind. */}
      <PopoverContent role="group" aria-label={label ?? title} data-one="" data-one-look={look} data-one-pop={id}
        side="bottom" align="start" sideOffset={4} collisionPadding={8}
        className="cm-no-scrollbar max-h-[round(down,var(--radix-popover-content-available-height),1px)] overflow-y-auto p-0"
        style={{ ...vars, width: w + 2, animation: "none" }}
        onOpenAutoFocus={event => { if (!byKey) event.preventDefault(); }}
        onInteractOutside={event => {
          const target = event.target as Element;
          // Radix waits for the click before it closes, and by then the opener's own `onClick` has run: what this press opened
          // would close at once. `openPop` decides for every opener.
          if (target.closest("[data-opens]")) event.preventDefault();
          // The pane takes the focus back by itself, and so does a menu that fades out after its entry opened this: nobody has left.
          if (event.detail.originalEvent.type === "focusin" && (target === back?.() || target.closest('[role="menu"][data-state="closed"]'))) event.preventDefault();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const { activeElement } = document;
          // WebKit gives the focus to the main box when a button in it is pressed: as with <body>, nobody has it.
          const free = !activeElement || activeElement === document.body || activeElement === opener || activeElement.matches("[data-one-main]");
          // Else another pop-up is there, or a window or a press outside has taken the focus.
          if (open || !free) return;
          ((byKey ? null : back?.()) ?? opener ?? back?.())?.focus({ preventScroll: true });
        }}>
        {title && (
          <div className="flex gap-2.5 px-3.5 pt-3 pb-2 leading-5">
            <Fit text={title} className="text-ui leading-5 font-semibold text-cm-text" />
            <span className="min-w-0 flex-1 truncate text-xs leading-5 text-cm-faint">{note}</span>
          </div>
        )}
        <Body />
      </PopoverContent>
    </Popover>
  );
}
