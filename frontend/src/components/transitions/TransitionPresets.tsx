import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Lightbulb, SlidersHorizontal } from "../../lib/icons";
import { useFxRackStore } from "../../lib/fxRack";
import { CONTROL_COPY, GUIDE_COPY, PRESET_BLURBS, PRESET_LABELS, presetHeading } from "../../lib/transitions/copy";
import { PICKER_HEADING_GAP, PRESET_COLUMNS, PRESET_PICKER_HEIGHT, PRESET_SKETCH, type CellPreset } from "../../lib/transitions/presetGroups";
import { isGuided, isOldType, type GuideCard, type GuidedPreset, type Verdicts } from "../../lib/transitions/presetGuide";
import type { NamedPreset, Preset } from "../../lib/transitions/types";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Tip } from "../ui/tooltip";
import { TransitionGuideCard, VerdictMark } from "./TransitionGuideCard";

/** A type's 24 × 12 sketch: the outgoing line faint, the incoming one in its group's colour (`--group`). */
function PresetSketch({ preset }: { preset: CellPreset }) {
  const { out, in: inn, dashed } = PRESET_SKETCH[preset];
  const dash = dashed ? "2 2" : undefined;
  return (
    <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true" className="shrink-0 fill-none @max-[1900px]/editor:hidden">
      <polyline points={out} strokeWidth={1.5} strokeDasharray={dash} className="stroke-cm-faint" />
      <polyline points={inn} strokeWidth={1.5} strokeDasharray={dash} className="stroke-(--group)" />
    </svg>
  );
}

function PresetCell({ preset, pressed, ariaDisabled, tip, line, onClick }: {
  preset: CellPreset; pressed: boolean; ariaDisabled: boolean; tip: string; line: ReactNode; onClick(): void;
}) {
  return (
    <Tip text={tip}>
      <button
        type="button"
        data-preset={preset}
        aria-pressed={pressed}
        aria-disabled={ariaDisabled || undefined}
        onClick={onClick}
        className={cn(
          "flex h-13 min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-ui text-cm-text inset-ring outline-none transition-[background-color,color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97] @max-[1900px]/editor:px-1.5",
          pressed
            ? "bg-(--cm-selected) font-semibold inset-ring-cm-cyan"
            : "bg-(--cm-field) inset-ring-cm-border hover:bg-(--cm-selected) hover:inset-ring-cm-border-hi",
          ariaDisabled && "cursor-not-allowed opacity-50",
        )}
      >
        <PresetSketch preset={preset} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{PRESET_LABELS[preset]}</span>
          {line}
        </span>
      </button>
    </Tip>
  );
}

/** The pair's guidance: a verdict per type, the one suggested and the card of the type in force. */
export interface PresetGuide { verdicts: Verdicts | null; suggested: GuidedPreset | null; card: GuideCard }

/** The editor scopes opening focus to this group. A locked Auto cell still calls onChange so the editor can explain the lock.
 *  `resolved` is the type Auto plays, named in the heading («Αυτόματο → Αλλαγή μπάσου»). The card stands to the right of
 *  the types where both fit (an editor of 1,400 px or more), else it opens from «Οδηγίες». */
export function TransitionPresets({ value, onChange, autoLocked = false, resolved = null, guide = null }: {
  value: Preset; onChange(p: Preset): void; autoLocked?: boolean; resolved?: NamedPreset | null; guide?: PresetGuide | null;
}) {
  const fx = useFxRackStore().available;
  const heading = presetHeading(value, resolved);
  const played = value === "auto" ? resolved ?? value : value;
  // Without the FX rack the echo types play as a plain cut: the card and the tooltip say so first.
  const noEcho = !fx && (played === "echo_tail" || played === "echo_out");
  const card = guide && (noEcho ? { ...guide.card, why: CONTROL_COPY.echoNoFx } : guide.card);
  const tipOf = (p: CellPreset) => {
    if (p === "auto" && autoLocked) return CONTROL_COPY.autoLocked;
    if (p === "echo_tail" && !fx) return CONTROL_COPY.echoNoFx;
    return guide?.verdicts && isGuided(p) ? `${PRESET_BLURBS[p]}. ${guide.verdicts[p].why}` : PRESET_BLURBS[p];
  };
  const lineOf = (p: CellPreset) => {
    if (p === "auto" || p === "none") return <span className="truncate text-2xs font-normal text-cm-faint">{p === "auto" ? GUIDE_COPY.autoLine : GUIDE_COPY.noneLine}</span>;
    return guide?.verdicts && isGuided(p) ? <VerdictMark verdict={p === guide.suggested ? "suggested" : guide.verdicts[p].verdict} /> : null;
  };
  return (
    <div className="flex min-w-0 gap-4" style={{ height: PRESET_PICKER_HEIGHT }}>
      <div role="group" aria-label={CONTROL_COPY.presets} data-transition-presets
        className="flex min-w-0 flex-1 flex-col" style={{ gap: PICKER_HEADING_GAP }}>
        <div data-preset-heading className="flex h-5 min-w-0 shrink-0 items-baseline gap-2.5 overflow-hidden whitespace-nowrap">
          <span className="micro-label w-25 shrink-0 text-cm-muted">{CONTROL_COPY.presets}</span>
          {/* One line of text, so its box stands on whole pixels whatever the name's width. */}
          <span className="min-w-0 flex-1 truncate text-ui text-cm-faint">
            <span className="font-semibold text-cm-text">{heading.name}</span>
            {isOldType(played) && <span data-old-type className="ml-2.5 text-cm-amber">{GUIDE_COPY.oldType}</span>}
            <span className="ml-2.5">{heading.blurb}</span>
          </span>
          {value === "custom" && (
            <button type="button" data-preset="custom" aria-pressed="true"
              className="flex h-5 w-26 shrink-0 items-center gap-1 self-center rounded-full border border-cm-text bg-cm-text/22 px-1.5 text-2xs font-semibold text-cm-text outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <SlidersHorizontal aria-hidden="true" className="size-3 shrink-0" />
              {PRESET_LABELS.custom}
            </button>
          )}
          {card && (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" data-guide-button
                  className="flex h-5 w-20 shrink-0 items-center gap-1 self-center rounded-full border border-cm-border-hi px-2 text-2xs font-semibold text-cm-text outline-none hover:bg-(--cm-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[1400px]/editor:hidden">
                  <Lightbulb aria-hidden="true" className="size-3 shrink-0" />
                  {GUIDE_COPY.open}
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="end" className="w-90">
                <TransitionGuideCard card={card} />
              </PopoverContent>
            </Popover>
          )}
        </div>
        <div className="grid min-h-0 grid-cols-[repeat(5,round(down,calc((100%-64px)/5),1px))] gap-4 @max-[1700px]/editor:grid-cols-[repeat(5,round(down,calc((100%-24px)/5),1px))] @max-[1700px]/editor:gap-1.5">
          {PRESET_COLUMNS.map(column => (
            <div key={column.label} data-preset-column className="flex min-w-0 flex-col gap-1.5"
              style={{ "--group": `var(${column.token})` } as CSSProperties}>
              {/* The divider: 16 px of text, 3 px and a line in the group's colour, over the types of that group. */}
              <span className="flex h-5 min-w-0 items-center gap-1.5 border-b border-(color:--group)/50 pb-[3px] text-2xs text-cm-muted">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-(--group)" />
                <span className="truncate">{column.label}</span>
              </span>
              {column.members.map(p => (
                <PresetCell
                  key={p}
                  preset={p}
                  pressed={p === value}
                  ariaDisabled={p === "auto" && autoLocked}
                  tip={tipOf(p)}
                  line={lineOf(p)}
                  onClick={() => { if (p !== value) onChange(p); }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      {card && <TransitionGuideCard card={card} className="w-85 shrink-0 border-l border-cm-border pl-4 @min-[1700px]/editor:w-140 @max-[1400px]/editor:hidden" />}
    </div>
  );
}
