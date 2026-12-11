import { useId } from "react";
import { DEFAULT_PREFS, usePref } from "../../lib/prefs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsLink } from "../SettingsLink";
import { useMilkdropView, type MilkdropView } from "../../lib/projectm";
import { BACKGROUND_OPTIONS, isBackgroundId } from "./backgrounds";

/** What the popup says under the switch: why there is no picture, else the presets' warning. */
export const projectmLine = (state: MilkdropView["state"]): string =>
  state === "empty" ? "Δεν υπάρχουν presets ακόμη."
    : state === "failed" ? "Το ProjectM δεν λειτουργεί εδώ."
      : "Τα presets δεν έχουν ελεγχθεί για αναλαμπές.";

/** The popup's lines for ProjectM: when it shows, and where its presets are kept. */
function ProjectMOptions() {
  const [onlyPlaying, setOnlyPlaying] = usePref("backgroundOnlyPlaying");
  const { state } = useMilkdropView();
  return (
    <div data-projectm-options className="space-y-1.5 pt-1">
      <label className="flex items-center justify-between gap-3 text-xs text-cm-text">
        Μόνο όταν παίζει μουσική
        <Switch size="sm" checked={onlyPlaying} onCheckedChange={setOnlyPlaying} />
      </label>
      <p className="text-2xs text-cm-muted">
        {projectmLine(state)}{" "}
        <SettingsLink to="/settings?section=milkdrop" className="text-cm-cyan underline-offset-2 hover:underline">Ρυθμίσεις MilkDrop</SettingsLink>
      </p>
    </div>
  );
}

export default function BackgroundPicker({ compact = false, hideLabel = false }: { compact?: boolean; hideLabel?: boolean }) {
  const id = useId();
  const [background, setBackground] = usePref("background");
  const selectedBackground = isBackgroundId(background) ? background : DEFAULT_PREFS.background;
  return (
    <div className={compact ? "flex min-w-0 items-center justify-between gap-2" : "space-y-1.5"}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "shrink-0 text-2xs font-medium text-cm-muted"}>Φόντο</label>
      <Select
        value={selectedBackground}
        onValueChange={(value) => { if (isBackgroundId(value)) setBackground(value); }}
      >
        <SelectTrigger id={id} aria-label="Φόντο εφαρμογής" data-background-value={selectedBackground} size="sm" className={compact ? "w-[170px] shrink-0 text-xs" : "min-w-0 w-full text-xs"}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {BACKGROUND_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value} data-background-option={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {!compact && selectedBackground === "projectm" && <ProjectMOptions />}
    </div>
  );
}
