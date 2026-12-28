import { cn } from "../../lib/cn";
import { Check, CircleDot, HelpCircle, ThumbsUp, TriangleAlert, type AppIcon } from "../../lib/icons";
import { GUIDE_COPY } from "../../lib/transitions/copy";
import type { GuideCard, Verdict } from "../../lib/transitions/presetGuide";
import { holdWholeWidth } from "../../lib/wholeWidth";

/** One shape per verdict, so it reads without its colour. */
const MARKS: Record<Verdict | "suggested", { Icon: AppIcon; ink: string }> = {
  suggested: { Icon: ThumbsUp, ink: "text-cm-cyan" },
  good: { Icon: Check, ink: "text-cm-chartreuse" },
  ok: { Icon: CircleDot, ink: "text-cm-muted" },
  avoid: { Icon: TriangleAlert, ink: "text-cm-amber" },
  unknown: { Icon: HelpCircle, ink: "text-cm-faint" },
};

/** The mark and its word: under a type's name in the picker, and as the card's title. */
export function VerdictMark({ verdict, title = false }: { verdict: Verdict | "suggested"; title?: boolean }) {
  const { Icon, ink } = MARKS[verdict];
  return (
    <span data-verdict={verdict} className={cn("flex min-w-0 items-center", title ? "h-5 gap-1.5 text-ui font-semibold" : "h-4 gap-1 text-2xs font-normal", ink)}>
      <Icon aria-hidden="true" className={cn("shrink-0", title ? "size-4" : "size-3")} />
      <span className="min-w-0 truncate">{(title ? GUIDE_COPY.title : GUIDE_COPY.verdict)[verdict]}</span>
    </span>
  );
}

/** What the type in force means for this pair: its verdict and the fact behind it, where the change sits on the outgoing
 *  track, what to listen for in the preview and when to leave it. Beside the picker, or in its popover when that is narrow. */
export function TransitionGuideCard({ card, className }: { card: GuideCard; className?: string }) {
  return (
    <section aria-label={GUIDE_COPY.card} data-guide-card className={cn("flex min-w-0 flex-col gap-2.5", className)}>
      <div className="flex min-w-0 flex-col gap-1">
        {card.verdict && <VerdictMark verdict={card.suggested ? "suggested" : card.verdict} title />}
        <p className="text-ui text-cm-text">{card.why}</p>
      </div>
      {/* The caption over its text; in the narrow card (an editor under 1,700 px) it leads the text's own line, as 222 px do not hold three more. */}
      <dl className="flex flex-col gap-2.5 text-xs">
        {card.rows.map(({ label, text }) => (
          <div key={label}>
            <dt className="flex @max-[1700px]/editor:mr-1.5 @max-[1700px]/editor:inline-flex">
              <span ref={holdWholeWidth} className={cn("rounded-[5px] px-1.5 font-semibold", label === GUIDE_COPY.notWhen ? "bg-cm-amber/14 text-cm-amber" : "bg-cm-cyan/14 text-cm-cyan")}>{label}</span>
            </dt>
            <dd className="mt-1 text-cm-muted @max-[1700px]/editor:mt-0 @max-[1700px]/editor:inline">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
