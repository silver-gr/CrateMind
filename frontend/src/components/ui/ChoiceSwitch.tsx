/** React Bits / David Haz. Motion borrowed from 8252a56864a29d98e990b88e7c45bb0ddb81a124 (retrieved 2026-11-30).
 * https://github.com/DavidHDev/react-bits/blob/8252a56864a29d98e990b88e7c45bb0ddb81a124/src/ts-tailwind/Micro/RubberSegment/RubberSegment.tsx
 * License: MIT + Commons Clause; see src/components/backgrounds/REACT_BITS_LICENSE.txt (public/licenses/react-bits.txt).
 * CrateMind: only RubberSegment's two-edge travel is taken (the leading edge moves first, the trailing edge follows),
 * as two CSS transitions with no overshoot. The control itself is our ChoiceGroup: toggle buttons, tokens, wrapping.
 * No drag, flick, rubber-band, squash, label copy or motion import.
 */
import { Fragment, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** "neutral": a raised key in the text colour and a faint fill under the pointer, for a choice of icons (the theme). */
export type ChoiceTone = "cyan" | "violet" | "rose" | "neutral";
export type ChoiceSwitchSize = "xs" | "sm" | "icon";
export type ChoiceOrientation = "horizontal" | "vertical";
export interface ChoiceOption<T extends string> {
  value: T;
  label: ReactNode;
  tone?: ChoiceTone;
  /** This option alone cannot be picked. */
  disabled?: boolean;
  /** Keeps the switch's props on a direct button child, so the sliding thumb can measure it. */
  renderButton?: (props: ComponentProps<"button">) => ReactNode;
}

/** A button's place inside the group, as offsetLeft/offsetTop/offsetWidth/offsetHeight give it. */
export interface ChoiceBox { left: number; top: number; width: number; height: number }

/** How long each edge of the lit box travels, and how long the trailing edge waits (upstream's lead and trail). */
export const THUMB_TRAVEL_MS = 180;
export const THUMB_TRAIL_MS = 40;

/** Which edge starts at once and which waits: the edge on the side the box travels to leads. */
export function thumbTransition(from: Pick<ChoiceBox, "left" | "width"> | null, to: Pick<ChoiceBox, "left" | "width">): { leftDelayMs: number; rightDelayMs: number } {
  if (!from) return { leftDelayMs: 0, rightDelayMs: 0 };
  const travel = to.left + to.width / 2 - (from.left + from.width / 2);
  if (travel > 0) return { leftDelayMs: THUMB_TRAIL_MS, rightDelayMs: 0 };
  if (travel < 0) return { leftDelayMs: 0, rightDelayMs: THUMB_TRAIL_MS };
  return { leftDelayMs: 0, rightDelayMs: 0 };
}

/** True when the buttons no longer sit on one line: then there is no sliding box, each button lights in place. */
export function wraps(tops: readonly number[]): boolean {
  return tops.some(top => top !== tops[0]);
}

/** The lit box's inset inside a group `groupWidth` wide, or null when the button is not laid out (a hidden section). */
export function thumbInset(box: ChoiceBox | null, groupWidth: number): { left: number; right: number; top: number; height: number } | null {
  if (!box || box.width <= 0 || box.height <= 0) return null;
  return { left: box.left, right: Math.max(0, groupWidth - box.left - box.width), top: box.top, height: box.height };
}

const GROUP: Record<ChoiceSwitchSize, string> = {
  xs: "relative inline-flex items-center rounded-lg border surface-field p-0.5",
  sm: "relative inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border surface-field p-0.5",
  icon: "relative inline-flex shrink-0 items-center rounded-lg border surface-field p-0.5",
};
const BUTTON: Record<ChoiceSwitchSize, string> = {
  xs: "h-6 px-2.5 disabled:opacity-40",
  sm: "h-7 px-3 disabled:opacity-50",
  icon: "size-10 shrink-0 disabled:opacity-50",
};
/** A 28 px highlight and focus outline inside the vertical bar's 40 px hit area. */
export const VERTICAL_ICON_BUTTON = "relative flex h-7 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-cm-muted transition-colors duration-(--cm-dur-fast) before:pointer-events-none before:absolute before:inset-x-1.5 before:inset-y-0 before:rounded-md before:transition-colors before:duration-(--cm-dur-fast) hover:text-cm-text hover:before:bg-cm-contrast/10 focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-cm-cyan aria-pressed:text-cm-cyan aria-pressed:before:bg-cm-cyan/15 aria-pressed:hover:text-cm-cyan aria-pressed:hover:before:bg-cm-cyan/25 disabled:pointer-events-none disabled:opacity-50";
const INK: Record<ChoiceTone, string> = { cyan: "aria-pressed:text-cm-cyan", violet: "aria-pressed:text-cm-violet", rose: "aria-pressed:text-cm-rose", neutral: "aria-pressed:text-cm-text not-aria-pressed:hover:bg-cm-contrast/7" };
/* The lit look, on the pressed button itself while there is no sliding box (first paint, a wrapped group). */
const LIT_PRESSED: Record<ChoiceTone, string> = {
  cyan: "aria-pressed:bg-cm-cyan/14 aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.3)]",
  violet: "aria-pressed:bg-cm-violet/14 aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-violet)_l_c_h/0.3)]",
  rose: "aria-pressed:bg-cm-rose/14 aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-rose)_l_c_h/0.3)]",
  neutral: "aria-pressed:bg-cm-contrast/14 aria-pressed:shadow-[inset_0_0_0_1px_var(--cm-border-hi)] light:aria-pressed:bg-cm-panel-2 light:aria-pressed:shadow-[0_0_0_1px_var(--cm-border),0_1px_2px_var(--cm-border-hi)]",
};
const LIT_THUMB: Record<ChoiceTone, string> = {
  cyan: "bg-cm-cyan/14 shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.3)]",
  violet: "bg-cm-violet/14 shadow-[inset_0_0_0_1px_oklch(from_var(--cm-violet)_l_c_h/0.3)]",
  rose: "bg-cm-rose/14 shadow-[inset_0_0_0_1px_oklch(from_var(--cm-rose)_l_c_h/0.3)]",
  neutral: "bg-cm-contrast/14 shadow-[inset_0_0_0_1px_var(--cm-border-hi)] light:bg-cm-panel-2 light:shadow-[0_0_0_1px_var(--cm-border),0_1px_2px_var(--cm-border-hi)]",
};

interface Thumb { left: number; right: number; top: number; bottom: number; height: number; leftDelayMs: number; rightDelayMs: number; slide: boolean }

export interface ChoiceSwitchProps<T extends string> {
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  /** xs: 24 px buttons (bulk bar), sm: 28 px (Settings), icon: 40 px square (Library). */
  size?: ChoiceSwitchSize;
  orientation?: ChoiceOrientation;
  /** Omit the group's field, border and inset, keeping just the buttons and their lit box. */
  bare?: boolean;
  className?: string;
}

/**
 * ChoiceGroup with a lit box that slides to the option picked (about 0.2 s, the leading edge first). It reads and
 * works exactly as ChoiceGroup: toggle buttons in a group. Under reduced motion, on first paint and after a resize
 * the box jumps; while the buttons wrap onto two lines each lights in place, as ChoiceGroup does.
 */
export function ChoiceSwitch<T extends string>({ value, options, onChange, ariaLabel, disabled, size = "sm", orientation = "horizontal", bare = false, className }: ChoiceSwitchProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const last = useRef<{ box: ChoiceBox; value: T; orientation: ChoiceOrientation } | null>(null);
  const [thumb, setThumb] = useState<Thumb | null>(null);
  const vertical = orientation === "vertical";
  const bareVerticalIcon = bare && vertical && size === "icon";
  const index = options.findIndex(option => option.value === value);
  const tone = options[index]?.tone ?? "cyan";

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group || bareVerticalIcon) return undefined;
    const place = () => {
      const buttons = [...group.querySelectorAll<HTMLButtonElement>(":scope > button")];
      const button = buttons[index];
      const box = button ? { left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight } : null;
      const wrapped = vertical ? wraps(buttons.map(b => b.offsetLeft)) : wraps(buttons.map(b => b.offsetTop));
      const inset = wrapped ? null : thumbInset(box, group.clientWidth);
      if (!inset || !box) {
        last.current = null;
        setThumb(null);
        return;
      }
      // Only a change of value slides; a new size or a first placement jumps.
      const slide = last.current !== null && last.current.value !== value;
      const along = (bounds: ChoiceBox) => vertical ? { left: bounds.top, width: bounds.height } : bounds;
      const delays = thumbTransition(slide ? along(last.current!.box) : null, along(box));
      const bottom = Math.max(0, group.clientHeight - box.top - box.height);
      const sameOrientation = last.current?.orientation === orientation;
      last.current = { box, value, orientation };
      setThumb(prev => (prev && sameOrientation && prev.left === inset.left && prev.right === inset.right && prev.top === inset.top && prev.height === inset.height && prev.bottom === bottom ? prev : { ...inset, bottom, ...delays, slide: slide && sameOrientation }));
    };
    place();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(place);
    observer.observe(group);
    for (const button of group.querySelectorAll(":scope > button")) observer.observe(button);
    return () => observer.disconnect();
  }, [index, value, options.length, orientation, bare, vertical, bareVerticalIcon]);

  return (
    <div ref={groupRef} role="group" aria-label={ariaLabel} data-slot="choice-switch" data-orientation={vertical ? "vertical" : undefined} data-thumb={thumb && !bareVerticalIcon ? "" : undefined} className={cn(bare ? "relative inline-flex shrink-0 items-center" : GROUP[size], vertical && "flex-col flex-nowrap", className)}>
      {thumb && !bareVerticalIcon && (
        <span
          aria-hidden="true"
          data-instant={thumb.slide ? undefined : ""}
          data-disabled={disabled || options[index]?.disabled ? "" : undefined}
          style={{ left: thumb.left, right: thumb.right, top: thumb.top, bottom: vertical ? thumb.bottom : undefined, height: vertical ? undefined : thumb.height, "--cs-l": `${thumb.leftDelayMs}ms`, "--cs-r": `${thumb.rightDelayMs}ms` } as CSSProperties}
          className={cn(
            "pointer-events-none absolute rounded-md data-[disabled]:opacity-50 data-[instant]:[transition:none] motion-reduce:[transition:none]",
            vertical
              ? "[transition:top_180ms_var(--ease-out)_var(--cs-l),bottom_180ms_var(--ease-out)_var(--cs-r),background-color_120ms_ease,box-shadow_120ms_ease]"
              : "[transition:left_180ms_var(--ease-out)_var(--cs-l),right_180ms_var(--ease-out)_var(--cs-r),background-color_120ms_ease,box-shadow_120ms_ease]",
            LIT_THUMB[tone],
          )}
        />
      )}
      {options.map(option => {
        const props: ComponentProps<"button"> = {
          type: "button",
          "aria-pressed": value === option.value,
          disabled: disabled || option.disabled,
          onClick: () => onChange(option.value),
          className: bareVerticalIcon ? VERTICAL_ICON_BUTTON : cn(
            "relative cursor-pointer rounded-md text-xs font-medium text-cm-muted duration-(--cm-dur-fast) hover:text-cm-text focus-visible:ring-2 focus-visible:ring-cm-cyan/60 focus-visible:outline-none disabled:pointer-events-none",
            BUTTON[size],
            INK[option.tone ?? "cyan"],
            // With the box in place only the text colour eases: the button's own lit look goes at once, so the two never overlap.
            thumb ? "transition-[color]" : cn("transition-[background-color,color,box-shadow]", LIT_PRESSED[option.tone ?? "cyan"]),
          ),
        };
        return option.renderButton
          ? <Fragment key={option.value}>{option.renderButton(props)}</Fragment>
          : <button key={option.value} {...props}>{option.label}</button>;
      })}
    </div>
  );
}
