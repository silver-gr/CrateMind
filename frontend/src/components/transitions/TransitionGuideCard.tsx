import { cn } from "../../lib/cn";
import { Check, CircleDot, HelpCircle, ThumbsUp, TriangleAlert, type AppIcon } from "../../lib/icons";
import { GUIDE_COPY } from "../../lib/transitions/copy";
import type { GuideCard, Verdict } from "../../lib/transitions/presetGuide";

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
      <dl className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs @min-[1700px]/editor:gap-y-2 @min-[1700px]/editor:text-ui">
        {card.rows.map(row => (
          <div key={row.label} className="contents">
            <dt className="whitespace-nowrap text-cm-faint">{row.label}</dt>
            <dd className="min-w-0 text-cm-muted">{row.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
