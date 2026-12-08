import { cn } from "../../lib/cn";
import { SUBSTYLE_ICON, substyleColor } from "../../lib/icons";
import { valueLabel } from "../../lib/labels";

/**
 * A sub-genre as the Library's column shows it: its glyph before its name, both in its colour, in an outline pill (the
 * owner, 2026-12-04: bare, it read faintly on vivid backgrounds). `dashed` for one shown from the artist's confirmed genre.
 * A value outside the list («Chill») has no glyph and keeps the text colour. Also on the recommendation card.
 */
export function SubstylePill({ value, dashed, title, className }: { value: string; dashed?: boolean; title?: string; className?: string }) {
  const Mark = SUBSTYLE_ICON[value];
  const name = valueLabel(value);
  return (
    <span data-substyle={value} style={{ color: substyleColor(value) }} title={title ?? name}
      className={cn("inline-flex max-w-full items-center gap-1 rounded-[5px] border border-current/50 bg-cm-bg/55 px-1.5 text-ui font-medium leading-5", dashed && "border-dashed", className)}>
      {Mark && <Mark aria-hidden="true" color="inherit" className="size-4 shrink-0" />}
      <span className="truncate">{name}</span>
    </span>
  );
}
