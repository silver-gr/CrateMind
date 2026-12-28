import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { holdWholeWidth } from "../../lib/wholeWidth";

/** The Mac's modifier glyphs. Each is a key of its own, never joined to a letter in one cap. */
const MODIFIER_GLYPHS = new Set(["⌘", "⌥", "⇧", "⌃"]);

/** A shortcut's keys, one per cap: «⌘B» is ⌘ and B, «Ctrl+.» is Ctrl and «.», «⇧⌘K» is three. A lone key stays one. */
export function shortcutKeys(text: string): string[] {
  const keys: string[] = [];
  let rest = "";
  for (const char of text) {
    if (MODIFIER_GLYPHS.has(char)) keys.push(char);
    else rest += char;
  }
  // A plus joins keys only when something follows it, so «Ctrl++» is Ctrl and «+».
  for (const key of rest.split(/\s*\+\s*(?=.)/)) if (key.trim()) keys.push(key.trim());
  return keys;
}

/** One key cap. A modifier glyph is set in the system's font (`cm-key-glyph`, index.css): the mono font's ⌘ is small and thin. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  const glyph = typeof children === "string" && MODIFIER_GLYPHS.has(children);
  return (
    <kbd
      className={cn(
        "inline-flex shrink-0 whitespace-nowrap min-w-[1.4rem] items-center justify-center rounded-[5px] border border-cm-contrast/15 bg-cm-contrast/5 px-1.5 py-0.5 font-mono text-2xs text-cm-muted shadow-[inset_0_-1px_0_var(--color-cm-border)]",
        glyph && "cm-key-glyph px-1 text-xs",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** A whole shortcut, one cap per key (the owner, 2026-12-04: «⌘B» in one cap read badly). */
export function Keys({ combo, className }: { combo: string; className?: string }) {
  return (
    <span data-keys={combo} className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {shortcutKeys(combo).map((key, at) => <Kbd key={at}>{key}</Kbd>)}
    </span>
  );
}

/** Small caps, one per key as in the Mac's own menus; alternatives («↑ / ↓») keep a plain slash between their caps (8 px wide, so the caps beside it stay whole), and
 *  each glyph still gets the system's font. A one-character key is an 18 px square; a word («Space») is as wide as its
 *  text, held at the next whole pixel once it is laid out, so every cap is a whole number of pixels wide. */
const SMALL_KEYS = {
  tip: { row: "text-(--cm-tip-text)", cap: "bg-(--cm-tip-key)" },
  menu: { row: "text-cm-muted", cap: "bg-cm-contrast/10" },
} as const;

function SmallKeys({ combo, on }: { combo: string; on: keyof typeof SMALL_KEYS }) {
  // null stands for the slash between alternatives.
  const keys = combo.split(/( \/ )/).flatMap<string | null>(part => part === " / " ? [null] : shortcutKeys(part));
  return (
    <span {...{ [`data-${on}-keys`]: combo }} className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-2xs leading-4", SMALL_KEYS[on].row)}>
      {keys.map((key, index) => key === null
        ? <span key={index} className="inline-flex w-2 justify-center opacity-70">/</span>
        : (
          <span key={index} {...{ [`data-${on}-key`]: "" }} ref={[...key].length > 1 ? holdWholeWidth : undefined}
            className={cn("inline-flex h-4.5 items-center justify-center rounded-[4px]", [...key].length > 1 ? "min-w-4.5 px-1" : "w-4.5", SMALL_KEYS[on].cap, MODIFIER_GLYPHS.has(key) && "cm-key-glyph")}>
            {key}
          </span>
        ))}
    </span>
  );
}

/** The keys in a tooltip (the owner, 2026-12-14: «⌘,» in one pill read as one key). */
export function TipKeys({ combo }: { combo: string }) {
  return <SmallKeys combo={combo} on="tip" />;
}

/** The keys at the end of a menu row, in the tooltips' caps (the owner, 2026-12-28: plain «⌘,» beside them looked poor). */
export function MenuKeys({ combo }: { combo: string }) {
  return <SmallKeys combo={combo} on="menu" />;
}

export function TipWithKey({ children, shortcut }: { children: ReactNode; shortcut?: string }) {
  if (!shortcut) return children;
  return <span className="flex items-center gap-1.5"><span className="min-w-0">{children}</span><TipKeys combo={shortcut} /></span>;
}

/** A keyboard shortcut row: one or more keys + a description. */
export function KeyboardHint({ keys, label }: { keys: string | string[]; label: string }) {
  const arr = Array.isArray(keys) ? keys : [keys];
  return (
    <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-3 py-1 text-xs">
      <span className="flex flex-wrap gap-1">
        {arr.map((k, i) => (
          <Kbd key={i}>{k}</Kbd>
        ))}
      </span>
      <span className="text-pretty text-cm-muted">{label}</span>
    </div>
  );
}
