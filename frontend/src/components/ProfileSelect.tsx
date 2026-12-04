import { cn } from "../lib/cn";
import { Info, type AppIcon } from "../lib/icons";
import { valueLabel } from "../lib/labels";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A labelled select of the profile editors (the inspector and «Χαρακτηρισμός tracks»). */
export function ProfileSelect({
  label,
  value,
  options,
  onChange,
  info,
  icons,
  format = valueLabel,
  placeholder = "—",
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  /** Shown while no option is chosen (e.g. the confirmed artist genre a track falls back to). */
  placeholder?: string;
  /** Option text; defaults to valueLabel. */
  format?: (v: string) => string;
  /** Optional per-option BPM range + description, listed in an (i) tooltip next to the label. */
  info?: Record<string, { bpm: string; description: string }>;
  /** Optional glyph per option (the sub-genres' SUBSTYLE_ICON): it stands for the option's (i), beside its name in the list of texts and before the chosen value. */
  icons?: Record<string, AppIcon>;
}) {
  const mark = (key: string, className: string) => {
    const Mark = icons?.[key];
    return Mark ? <Mark aria-hidden className={className} /> : null;
  };
  return (
    <label className="block min-w-0">
      <div className="mb-1 flex items-center gap-1 micro-caption text-cm-faint">
        <span className="min-w-0 wrap-anywhere">{label}</span>
        {info && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} role="img" aria-label={`${label}: BPM και περιγραφές`} className="inline-flex cursor-help text-cm-faint hover:text-cm-text">
                <Info className="h-3 w-3" />
              </span>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-sm text-left normal-case tracking-normal">
              <ul className="divide-y divide-cm-contrast/15">
                {Object.entries(info).map(([key, item]) => (
                  <li key={key} className={cn("py-1.5 first:pt-0.5 last:pb-0.5", key === value && "text-cm-cyan")}>
                    <div className="flex items-center gap-1.5">{mark(key, "size-3.5 shrink-0")}<span><span className="font-semibold">{valueLabel(key)}</span> <span className="font-mono font-normal text-cm-cyan">· {item.bpm} BPM</span></span></div>
                    <div className="font-normal opacity-65">{item.description}</div>
                  </li>
                ))}
              </ul>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full min-w-0 text-sm text-cm-text focus-visible:border-cm-cyan/40 focus-visible:ring-cm-cyan/30 [&>[data-slot=select-value]]:min-w-0">
          <SelectValue placeholder={placeholder}>
            {value && icons?.[value] ? <span className="flex min-w-0 items-center gap-2">{mark(value, "size-4 shrink-0")}<span className="truncate">{format(value)}</span></span> : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem
              key={o}
              value={o}
              leading={info?.[o] && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span role="img" aria-label={`${valueLabel(o)}: ${info[o].bpm} BPM. ${info[o].description}`} className={cn("inline-flex cursor-help", !icons?.[o] && "text-cm-faint hover:text-cm-text")}>
                      {mark(o, "size-4") ?? <Info className="h-3 w-3" />}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-xs text-left">
                    <div className="font-semibold">{valueLabel(o)} <span className="font-mono font-normal opacity-70">· {info[o].bpm} BPM</span></div>
                    <div className="opacity-80">{info[o].description}</div>
                  </TooltipContent>
                </Tooltip>
              )}
            >
              {format(o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}
