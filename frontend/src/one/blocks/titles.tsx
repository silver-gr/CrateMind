/** The titles of «Μία οθόνη»: a column's, and the name of what a pane shows. Both take the button props of what they open. */
import { useRef, type ComponentProps } from "react";
import { cn } from "../../lib/cn";
import type { DeckId } from "../../lib/player";
import type { Slot } from "../layout";
import { Fit, useWholeWidth } from "./word";

const DECK_INK = { A: "text-cm-deck-a", B: "text-cm-deck-b" } as const;

/** `deck`: the deck a title counts from («Μετά το A»). `plain`: takes no press. `onSort`: ⇧ and a press. */
export function ColumnTitle({ slot, h, name, pad, deck, filtered, sorted, plain, onSort, className, style, onPointerDown, onMouseDown, onClick, ...button }: {
  slot: Slot; h: number; name: string; pad?: number; deck?: DeckId; filtered?: boolean; sorted?: 1 | -1; plain?: boolean; onSort?(): void;
} & Omit<ComponentProps<"button">, "slot">) {
  const sorting = useRef(false);
  const words = useRef<HTMLSpanElement>(null);
  useWholeWidth(words, name);
  const box = cn("absolute top-0 flex items-center text-left micro-caption", filtered || sorted ? "text-cm-text" : "text-cm-faint", className);
  const place = { left: slot.x, width: slot.w, height: h, paddingLeft: pad, ...style };
  const marks = `${filtered ? "•" : ""}${sorted ? (sorted > 0 ? "↑" : "↓") : ""}`;
  const face = <>
    {/* The space is for whoever hears the title; at the end of a box it takes no room. */}
    <span ref={words} className="min-w-0 truncate">{deck ? `${name} ` : name}</span>
    {deck && <Fit text={deck} className={cn("ml-[3px] font-semibold", DECK_INK[deck])} />}
    {marks && <Fit text={marks} className="ml-1 text-cm-cyan" />}
  </>;
  if (plain) return <span className={box} style={place}>{face}</span>;
  return (
    <button type="button" {...button} style={place}
      className={cn("cursor-pointer outline-none hover:text-cm-text focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset", box)}
      // A menu opens on this event and a pop-up on the click: with ⇧ neither hears of the press, and the title takes no focus.
      onPointerDown={event => {
        sorting.current = event.shiftKey && event.button === 0 && !!onSort;
        if (!sorting.current) { onPointerDown?.(event); return; }
        event.preventDefault();
        onSort?.();
      }}
      onMouseDown={event => { if (sorting.current) event.preventDefault(); else onMouseDown?.(event); }}
      onClick={event => { if (!sorting.current || event.detail === 0) onClick?.(event); }}>
      {face}
    </button>
  );
}

/** «Συλλογή ▾», never wider than `max`. */
export function NameTitle({ name, max, big, className, style, ...button }: { name: string; max: number; big: boolean } & ComponentProps<"button">) {
  const words = useRef<HTMLSpanElement>(null);
  useWholeWidth(words, `${name} ${big} ${max}`);
  return (
    <button type="button" title={name} {...button} style={{ maxWidth: max, ...style }}
      className={cn("inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-cm-text outline-none",
        "hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-(--cm-focus)", className)}>
      {/* The display face's «Ό» begins before its own box: room to the left, or the cut takes the accent. */}
      <span ref={words} className={cn("-ml-1 title-display min-w-0 truncate pl-1", big ? "text-xl" : "text-lg", "leading-7")}>{name}</span>
      <Fit text="▾" className="text-xs text-cm-faint" />
    </button>
  );
}
