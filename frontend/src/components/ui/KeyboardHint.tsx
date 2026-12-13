import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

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

/** The keys in a tooltip, one small cap per key as in the Mac's own menus (the owner, 2026-12-14: «⌘,» in one pill read as one
 *  key); alternatives («↑ / ↓») keep a plain slash between their caps. Each glyph still gets the system's font. */
export function TipKeys({ combo }: { combo: string }) {
  // null stands for the slash between alternatives.
  const keys = combo.split(/( \/ )/).flatMap<string | null>(part => part === " / " ? [null] : shortcutKeys(part));
  return (
    <span data-tip-keys={combo} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-2xs leading-4 text-(--cm-tip-text)">
      {keys.map((key, index) => key === null
        ? <span key={index} className="opacity-70">/</span>
        : (
          <span key={index} data-tip-key=""
            className={cn("inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-[4px] bg-(--cm-tip-key) px-1", MODIFIER_GLYPHS.has(key) && "cm-key-glyph")}>
            {key}
          </span>
        ))}
    </span>
  );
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
