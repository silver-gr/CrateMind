import type { MouseEvent } from "react";
import { flushSync } from "react-dom";
import { Monitor, Moon, Sun, type AppIcon } from "../lib/icons";
import { setThemeAnimated, setThemeChoice, useThemeChoice, type ThemeChoice } from "../lib/theme";
import { ChoiceSwitch, type ChoiceOption } from "./ui/ChoiceSwitch";
import { Tip } from "./ui/tooltip";

/** The three choices, in the order the switch shows them: the system's, light, dark. */
export const THEME_CHOICES: { value: ThemeChoice; label: string; icon: AppIcon }[] = [
  { value: "system", label: "Σύστημα", icon: Monitor },
  { value: "light", label: "Ηλιακό Φως", icon: Sun },
  { value: "dark", label: "Νυχτερινό Κενό", icon: Moon },
];

/** The new theme opens as a circle from the pressed button's centre (a key press included). */
function choose(choice: ThemeChoice, event: MouseEvent<HTMLButtonElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  setThemeAnimated(choice, box.left + box.width / 2, box.top + box.height / 2, flushSync);
}

const OPTIONS: ChoiceOption<ThemeChoice>[] = THEME_CHOICES.map(({ value, label, icon: Icon }) => ({
  value, label, tone: "neutral",
  renderButton: props => (
    <Tip text={label}>
      <button {...props} aria-label={label} data-theme-choice={value} onClick={event => choose(value, event)}>
        <Icon aria-hidden="true" className="size-4" />
      </button>
    </Tip>
  ),
}));

/**
 * «Θέμα εμφάνισης» as a segmented control (the owner's references of 2026-12-18): a monitor for «Σύστημα», a sun and a
 * moon in one track, muted at rest, a faint fill under the pointer, and the chosen one on a raised key that slides to
 * the next pick (`ChoiceSwitch`, tone "neutral"). The same control in Settings and in the «Επιλογή φόντου» popup, the
 * only two places with the theme besides ⌘K. Each name is the button's accessible name and its tooltip.
 */
export function ThemeSwitch() {
  const [choice] = useThemeChoice();
  return (
    <ChoiceSwitch bare value={choice} options={OPTIONS} onChange={setThemeChoice} ariaLabel="Θέμα εμφάνισης"
      className="gap-0.5 rounded-lg border border-cm-border bg-cm-contrast/6 p-0.5" />
  );
}
