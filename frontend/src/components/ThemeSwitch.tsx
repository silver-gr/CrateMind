import { cn } from "../lib/cn";
import { Moon, PsySun, SystemTheme } from "../lib/icons";
import type { ThemeChoice } from "../lib/theme";

/** The three choices, in the order the switch shows them. */
export const THEME_CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Σύστημα" },
  { value: "dark", label: "Νυχτερινό Κενό" },
  { value: "light", label: "Ηλιακό Φως" },
];

/** Each tile's own look, whatever the app's theme: the dark one is dark, the light one light, «Σύστημα» in the app's own colours. */
const TILE: Record<ThemeChoice, string> = {
  system: "border-cm-border bg-cm-bg-2 text-cm-text",
  dark: "border-white/10 bg-[#121319] text-white/90",
  light: "border-black/10 bg-[#f4f5f8] text-[#15161b]",
};

/**
 * Settings › «Εμφάνιση» › «Θέμα εμφάνισης» (the owner's ask of 2026-12-10): three tiles in the manner of a system's
 * light/dark picker, «Σύστημα» with a half-dark half-light circle, «Νυχτερινό Κενό» a moon on dark, «Ηλιακό Φως» a
 * psychedelic sun on light. Toggle buttons in a named group, as the app's other choices.
 */
export function ThemeSwitch({ value, onChange }: { value: ThemeChoice; onChange: (choice: ThemeChoice) => void }) {
  return (
    <div role="group" aria-label="Θέμα εμφάνισης" data-theme-switch className="flex flex-wrap gap-2">
      {THEME_CHOICES.map(({ value: choice, label }) => {
        const on = choice === value;
        return (
          <button key={choice} type="button" aria-pressed={on} data-theme-choice={choice} onClick={() => onChange(choice)}
            className={cn(
              "flex h-10 cursor-pointer items-center gap-2 rounded-xl border px-3 text-ui font-medium transition-[box-shadow,transform] duration-(--cm-dur-fast) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan motion-safe:active:scale-[0.97]",
              TILE[choice],
              on ? "ring-2 ring-cm-cyan ring-offset-2 ring-offset-cm-bg" : "opacity-80 hover:opacity-100",
            )}>
            {choice === "system" && <><SystemTheme aria-hidden="true" className="size-5" />{label}</>}
            {choice === "dark" && <><Moon aria-hidden="true" className="size-5 text-[#b9a8ff]" />{label}</>}
            {/* A thin shadow lets the sun's white outlines read on the light tile. */}
            {choice === "light" && <><PsySun aria-hidden="true" className="size-7 drop-shadow-[0_0_1px_rgba(0,0,0,0.55)]" />{label}</>}
          </button>
        );
      })}
    </div>
  );
}
