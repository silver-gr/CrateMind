import { Badge } from "./badge";
import { cn } from "../../lib/cn";
import { statusLabel } from "../../lib/labels";
import type { LibraryProfile } from "../../lib/prefs";
import type { ChipTone } from "../../lib/queryChips";
import { STATUS_LOOK } from "../../lib/roleLook";
import { CHIP } from "../../lib/tones";

/* The filled pill's ground per tone: the status's own colour, with dark text punched out of it (white on the light
   theme's deeper colours), as the key pill. */
export const SOLID: Record<ChipTone, string> = {
  cyan: "bg-cm-cyan",
  blue: "bg-cm-blue",
  violet: "bg-cm-violet",
  chartreuse: "bg-cm-chartreuse",
  magenta: "bg-cm-magenta",
  amber: "bg-cm-amber",
  rose: "bg-cm-rose",
  muted: "bg-cm-muted",
};

/** A pill's word with a capital first letter (the owner, 2026-12-04: the status and the role pills). */
export const capFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** The filled pill's words: a capital first letter, and «BANGER» whole in capitals. */
export function pillLabel(status: string, profile?: LibraryProfile): string {
  return capFirst(statusLabel(status, profile, "short"));
}

/**
 * Compact DJ-status pill (shadcn Badge base). Returns null for unknown/empty so untagged rows stay quiet. `solid` is
 * the Library table's (the owner, 2026-12-04): the key pill's look, filled with the status's colour, with the
 * status's icon before its name.
 */
export function StatusBadge({
  status,
  profile,
  className,
  quietUnknown = true,
  solid = false,
}: {
  status?: string | null;
  profile?: LibraryProfile;
  className?: string;
  quietUnknown?: boolean;
  solid?: boolean;
}) {
  if (!status || (quietUnknown && status === "unknown")) return null;
  const known = Object.prototype.hasOwnProperty.call(STATUS_LOOK, status);
  const key = known ? status as keyof typeof STATUS_LOOK : "unknown";
  const { tone } = STATUS_LOOK[key];
  const full = statusLabel(key, profile);
  if (solid) {
    const Icon = known ? STATUS_LOOK[key].icon : null;
    const short = pillLabel(key, profile);
    const shortened = short.toLocaleLowerCase("el") !== full.toLocaleLowerCase("el");
    return (
      <span data-status-pill={key} title={shortened ? full : undefined} className={cn("inline-flex max-w-full items-center gap-1 rounded-[5px] px-1.5 text-ui font-bold leading-[22px] text-black/85 light:text-white", SOLID[tone], className)}>
        {Icon && <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />}
        <span className="truncate" aria-hidden={shortened || undefined}>{short}</span>
        {shortened && <span className="sr-only">{full}</span>}
      </span>
    );
  }
  return (
    <Badge
      variant="outline"
      className={cn(
        "rounded-md px-1.5 text-2xs font-medium",
        CHIP[tone],
        className,
      )}
    >
      {full}
    </Badge>
  );
}
