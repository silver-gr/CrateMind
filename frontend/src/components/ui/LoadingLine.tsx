import { cn } from "../../lib/cn";
import { Loader2 } from "../../lib/icons";

/**
 * The one way a page or a panel says it is loading: a small spinner and a line of text, centred. It stays invisible for
 * 200 ms and then fades in, so a local answer (tens of milliseconds) never flashes it and only a real wait shows it.
 * The fade is not behind `motion-safe`: reduced motion only shortens it, and the delay still hides the flash.
 */
export function LoadingLine({ label = "Φόρτωση…", className }: { label?: string; className?: string }) {
  return (
    <p role="status" className={cn("flex items-center justify-center gap-2 py-10 text-xs text-cm-muted animate-in fade-in-0 duration-150 delay-200 fill-mode-backwards", className)}>
      <Loader2 aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
      {label}
    </p>
  );
}
