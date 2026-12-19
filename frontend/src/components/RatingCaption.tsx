import { useId, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { Info } from "../lib/icons";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";

const CAPTION = "micro-caption text-cm-muted";

/** A field's existing tooltip can also be opened with a click, tap or key press. */
export function RatingCaption({ label, help, htmlFor, side = "top" }: {
  label: string;
  help: ReactNode;
  htmlFor?: string;
  side?: "top" | "right";
}) {
  const [open, setOpen] = useState(false);
  const helpId = useId();
  const name = `Πληροφορίες για «${label}»`;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      <Popover open={open} onOpenChange={setOpen}>
        <Tip text={help} side={side} off={open}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={name} data-local-space
              className={cn("-my-1 -ml-1 text-cm-muted aria-expanded:bg-cm-contrast/10 aria-expanded:text-cm-text",
                !htmlFor && "w-auto gap-1.5 px-1")}>
              <Info aria-hidden="true" className="size-4" />
              {!htmlFor && <span className={CAPTION}>{label}</span>}
            </Button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent side={side} align="start" collisionPadding={8} aria-label={name} aria-describedby={helpId}
          className="cm-no-scrollbar max-h-(--radix-popover-content-available-height) w-fit max-w-xs overflow-y-auto overscroll-contain px-2.5 py-1.5 text-ui leading-4 font-medium wrap-anywhere text-cm-text"
          // Radix loops Tab inside a popover. Read-only help returns focus to the button instead.
          onKeyDown={event => { if (event.key === "Tab") setOpen(false); }}>
          <div id={helpId}>{help}</div>
        </PopoverContent>
      </Popover>
      {htmlFor && <label htmlFor={htmlFor} className={CAPTION}>{label}</label>}
    </span>
  );
}
