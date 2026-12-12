import { cn } from "../lib/cn";
import { Monitor, Moon, Sun, type AppIcon } from "../lib/icons";
import type { ThemeChoice } from "../lib/theme";
import { Tip } from "./ui/tooltip";

/** The three choices, in the order the switch shows them: the system's, light, dark. */
export const THEME_CHOICES: { value: ThemeChoice; label: string; icon: AppIcon }[] = [
  { value: "system", label: "Σύστημα", icon: Monitor },
  { value: "light", label: "Ηλιακό Φως", icon: Sun },
  { value: "dark", label: "Νυχτερινό Κενό", icon: Moon },
];

/**
 * «Θέμα εμφάνισης» (the owner's reference of 2026-12-12, which replaced the three named tiles of 2026-12-10): three
 * icon buttons, a monitor for «Σύστημα», a sun and a moon, the chosen one on a soft square. In Settings they stand in
 * a small track; `bare` (the «Επιλογή φόντου» popup's last row) has no track. Each name is the button's accessible
 * name and its tooltip. Toggle buttons in a named group, as the app's other choices.
 */
export function ThemeSwitch({ value, onChange, bare = false }: {
  value: ThemeChoice;
  onChange: (choice: ThemeChoice) => void;
  bare?: boolean;
}) {
  return (
    <div role="group" aria-label="Θέμα εμφάνισης" data-theme-switch={bare ? "bare" : "track"}
      className={cn("inline-flex items-center gap-0.5", !bare && "rounded-lg bg-cm-contrast/5 p-0.5")}>
      {THEME_CHOICES.map(({ value: choice, label, icon: Icon }) => {
        const on = choice === value;
        return (
          <Tip key={choice} text={label}>
            <button type="button" aria-label={label} aria-pressed={on} data-theme-choice={choice} onClick={() => onChange(choice)}
              className={cn(
                "grid size-8 cursor-pointer place-items-center rounded-md transition-colors duration-(--cm-dur-fast) focus-visible:outline-2 focus-visible:outline-cm-cyan",
                on ? "bg-cm-contrast/10 text-cm-text" : "text-cm-muted hover:text-cm-text",
              )}>
              <Icon aria-hidden="true" className="size-4" />
            </button>
          </Tip>
        );
      })}
    </div>
  );
}
