import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The scale's own steps (index.css @theme) are font sizes, not text colours: without this, `text-ui` beside
// `text-cm-muted` would count as two colours and one would be dropped.
// The override is Tailwind 4's rule for a size after a line height: `leading-none text-2xl` keeps both, because a
// size sets no line height once one is chosen. tailwind-merge's default is still Tailwind 3's (the size removes the
// earlier `leading-*`) until its next major; a size that names its own line height after a slash replaces it either way.
const twMerge = extendTailwindMerge({
  override: { conflictingClassGroups: { "font-size": [] } },
  extend: { classGroups: { "font-size": [{ text: ["legend", "2xs", "ui"] }] } },
});

/** Merge Tailwind classes with conditional logic, de-duplicating conflicts. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
