import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The scale's own steps (index.css @theme) are font sizes, not text colours: without this, `text-ui` beside
// `text-cm-muted` would count as two colours and one would be dropped.
const twMerge = extendTailwindMerge({ extend: { classGroups: { "font-size": [{ text: ["legend", "2xs", "ui"] }] } } });

/** Merge Tailwind classes with conditional logic, de-duplicating conflicts. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
