import type { ComponentType } from "react";
import { cn } from "../../lib/cn";
import { ArrowRight, Ban, Blend, Play, Zap } from "../../lib/icons";
import type { ChipTone } from "../../lib/queryChips";
import { CHIP } from "../../lib/tones";
import { MIX_COPY, describeAuto, presetLabel } from "../../lib/transitions/copy";
import type { SetTransition } from "../../lib/transitions/types";
import { Badge } from "../ui/badge";
import { Tip } from "../ui/tooltip";

interface Props {
  transition: SetTransition;
  /** Both tracks can play on the stretch engine; otherwise the pair is cut, never mixed. */
  mixable: boolean;
  onEdit?: () => void;
  /** Absent: no preview control is rendered. */
  onPreview?: () => void;
}

interface Look { label: string; title: string; tone: ChipTone; icon: ComponentType<{ className?: string }> }

/** Label, tooltip, tone and glyph for one pair. Every string comes from `copy.ts`; keys and reason codes never surface. */
function pillLook(t: SetTransition, mixable: boolean): Look {
  const label = presetLabel(t.preset, t.resolved_preset);
  if (!mixable) return { label: MIX_COPY.unmixable, title: `${MIX_COPY.unmixable} · ${label}`, tone: "rose", icon: Ban };
  if (t.preset === "auto") return { label, title: describeAuto(t.reasons) || label, tone: "cyan", icon: Zap };
  if (t.preset === "none") return { label, title: t.persisted ? MIX_COPY.savedTransition : label, tone: "muted", icon: ArrowRight };
  return { label, title: t.persisted ? MIX_COPY.savedTransition : label, tone: "blue", icon: Blend };
}

/** The preview of a pair: revealed on the pair row's hover, keyboard focus and touch. The set timeline stands it on the
 *  row's spine, under the track numbers (the owner, 2026-12-12: the pair rows' parts aligned with nothing). */
export function TransitionPreview({ mixable, onPreview, className }: { mixable: boolean; onPreview: () => void; className?: string }) {
  return (
        <Tip text={MIX_COPY.previewTransition}>
        <button
          type="button"
          onClick={onPreview}
          disabled={!mixable}
          aria-label={MIX_COPY.previewTransition}
          data-transition-preview
          className={cn(
            // 20 px glyph, 32 px hit area via the pseudo-element.
            "relative grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-full bg-cm-cyan/12 text-cm-cyan before:absolute before:-inset-1.5 before:content-['']",
            "opacity-0 transition-[opacity,scale,background-color] duration-150 ease-out hover:bg-cm-cyan/20 active:scale-[0.94] motion-reduce:active:scale-100",
            "group-hover/connector:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan [@media(hover:none)]:opacity-100",
            "disabled:cursor-not-allowed disabled:bg-cm-line/5 disabled:text-cm-faint disabled:active:scale-100",
            className,
          )}
        >
          <Play aria-hidden="true" className="ml-px h-2.5 w-2.5" />
        </button>
        </Tip>
  );
}

/** The transition between two set rows: the pill that opens the editor, after its preview when `onPreview` is given. */
export function TransitionPill({ transition, mixable, onEdit, onPreview }: Props) {
  const { label, title, tone, icon: Icon } = pillLook(transition, mixable);
  return (
    <span className="inline-flex items-center gap-1">
      {onPreview && <TransitionPreview mixable={mixable} onPreview={onPreview} />}
      {/* A pill that cannot open keeps the native title: a disabled button gets no pointer events for the bubble. */}
      <Tip text={onEdit ? title : undefined}>
      <Badge asChild variant="outline" className={cn("cursor-pointer px-2 py-0.5 transition-[filter,scale] duration-150 ease-out hover:brightness-125 active:scale-[0.97] motion-reduce:active:scale-100 disabled:cursor-default", CHIP[tone])}>
        <button
          type="button"
          data-transition-pill
          data-persisted={transition.persisted || undefined}
          onClick={onEdit}
          disabled={!onEdit}
          title={onEdit ? undefined : title}
          aria-label={`${MIX_COPY.editorTitle}: ${label}`}
        >
          <Icon aria-hidden="true" className="h-3 w-3" />
          {label}
        </button>
      </Badge>
      </Tip>
    </span>
  );
}
