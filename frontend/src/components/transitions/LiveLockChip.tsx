import { cn } from "../../lib/cn";
import { Clock, Lock } from "../../lib/icons";
import { useLiveLock, type LockPair } from "../../lib/mix/liveLock";
import { formatClock } from "../../lib/trackStructure";
import { LOCK_COPY } from "../../lib/transitions/copy";
import { Tip } from "../ui/tooltip";

/** From here on the countdown is amber. */
const SOON_S = 30;

/**
 * The editor's header while a mix of this set is about to play this pair (the owner, 2026-12-18): how long a save still
 * changes what is heard now, then that it no longer does. A component of its own, so the 4 Hz reading redraws it alone.
 */
export function LiveLockChip({ pair, draftStartS }: { pair: LockPair; draftStartS: number | null }) {
  const lock = useLiveLock(pair, draftStartS);
  const state = lock?.state;
  const Icon = state === "locked" ? Lock : Clock;
  return <>
    {/* Mounted empty, so the change is announced; the seconds are not. */}
    <span role="status" className="sr-only">{state === "locked" ? LOCK_COPY.lockedTip : state === "passed" ? LOCK_COPY.passedTip : ""}</span>
    {lock && (
      <Tip side="bottom" text={LOCK_COPY[`${lock.state}Tip`]}>
        <span data-live-lock={lock.state} tabIndex={0}
          className={cn("flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap tabular-nums focus-visible:outline-2 focus-visible:outline-cm-cyan",
            state === "locked" ? "border-cm-rose/35 bg-cm-rose/12 text-cm-rose"
              : state === "passed" || lock.leftS <= SOON_S ? "border-cm-amber/35 bg-cm-amber/12 text-cm-amber"
              : "border-cm-border bg-cm-contrast/5 text-cm-muted")}>
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          {state === "locked" ? LOCK_COPY.locked : state === "passed" ? LOCK_COPY.passed : LOCK_COPY.open(formatClock(Math.floor(lock.leftS)))}
        </span>
      </Tip>
    )}
  </>;
}
