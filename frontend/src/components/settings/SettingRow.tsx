import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { usePref } from "../../lib/prefs";
import { ChoiceSwitch } from "../ui/ChoiceSwitch";
import { Switch } from "../ui/switch";

// A card's description and a row's help, in whole 20 px lines. At 19.5 px (`leading-relaxed`) a card or a row with an odd
// number of such lines was half a pixel high, and every box under it stood on half a pixel (measured 2026-12-28: the
// sections under «Βοήθεια» in «Γενικά» at y .5, five cards in «Εμφάνιση», «Συλλογή» and «Metadata» half a pixel high).
const HELP = "text-xs leading-5 text-pretty text-cm-muted";

/**
 * A group of settings in the Settings window: a small bold heading (with an optional action at its right and a line
 * under it), then its rows in a rounded, bordered box with a hairline between them. Anything else passed as a child
 * (a free paragraph, a list, a block of controls) is a row of the box too: it brings its own side padding (`px-4`) and
 * the box gives it the rows' 12 px above and below.
 */
export function SettingsCard({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  id?: string;
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} data-settings-card className={cn("min-w-0 scroll-mt-3", className)}>
      {(title || action) && (
        <div className="flex min-h-6 items-center justify-between gap-3 px-1 pb-1.5">
          {title && <h2 data-settings-heading className="min-w-0 text-ui leading-5 font-semibold text-cm-text transition-colors duration-500">{title}</h2>}
          {action}
        </div>
      )}
      {description && <p className={cn("px-1 pb-2", HELP)}>{description}</p>}
      <div className="flex min-w-0 flex-col divide-y divide-cm-border overflow-hidden rounded-xl border border-cm-border bg-cm-contrast/[0.03] [&>*:not([data-setting-row])]:py-3">{children}</div>
    </section>
  );
}

function useRowPadding() {
  const [density] = usePref("density");
  return density === "compact" ? "py-2" : "py-3";
}

/**
 * One setting: its label at the left and its control at the right edge of the same line (the control drops under the
 * label, still at the right, when the two do not fit), then the help under them. The help runs under the control too,
 * so a long explanation never becomes a narrow column beside a wide control.
 */
export function SettingRow({
  label,
  help,
  children,
  className,
  mark,
}: {
  label: ReactNode;
  help?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** A state mark before the text (the update row's ring): the label and its help then stand in one column beside it,
   *  with no gap between them, and the mark and the controls are both centred on the two lines together. */
  mark?: ReactNode;
}) {
  const padding = useRowPadding();
  const id = useId();
  const described = Boolean(help && children);
  const group = {
    role: described ? "group" : undefined,
    "aria-labelledby": described ? id : undefined,
    "aria-describedby": described ? `${id}-help` : undefined,
  };
  if (mark) {
    return (
      <div data-setting-row {...group} className={cn("flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1.5 px-4", padding, className)}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex shrink-0 items-center">{mark}</span>
          <div className="min-w-0">
            <div id={group["aria-labelledby"]} className="text-ui leading-5 font-medium text-cm-text">{label}</div>
            {/* The mark and the controls are centred on these two lines of 20 px: a 19 px one put them on half a pixel. */}
            {help && <div id={group["aria-describedby"]} className={HELP}>{help}</div>}
          </div>
        </div>
        {children && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>}
      </div>
    );
  }
  return (
    <div data-setting-row {...group} className={cn("min-w-0 px-4", padding, className)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-6 gap-y-1.5">
        <div id={group["aria-labelledby"]} className="min-w-0 text-ui leading-5 font-medium text-cm-text">{label}</div>
        {children && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>}
      </div>
      {help && <div id={group["aria-describedby"]} className={cn("mt-0.5", HELP)}>{help}</div>}
    </div>
  );
}

/**
 * An on/off setting, djay-style: the switch first, its label beside it (the label toggles it too), help under the
 * label. `ariaLabel` defaults to a text label.
 */
export function SettingToggle({
  label,
  help,
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
  className,
  centered = false,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  /** The switch centred on the label and help together, not on the label's line (a row standing alone, as a window's foot). */
  centered?: boolean;
  /** Controls at the row's right edge, beside the label and its help. */
  children?: ReactNode;
}) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const padding = useRowPadding();
  return (
    <div data-setting-row className={cn("flex min-w-0 gap-2.5 px-4", centered ? "items-center" : "items-start", padding, className)}>
      <Switch
        id={id}
        size="sm"
        className={centered ? undefined : "mt-[3px]"}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
        aria-describedby={helpId}
      />
      <div className="min-w-0">
        <label htmlFor={id} className={cn("text-ui leading-5 font-medium text-cm-text", disabled ? "cursor-default" : "cursor-pointer")}>
          {label}
        </label>
        {help && <div id={helpId} className={cn("mt-0.5", HELP)}>{help}</div>}
      </div>
      {children && <div className="ml-auto flex shrink-0 items-center gap-2 pl-3">{children}</div>}
    </div>
  );
}

/**
 * Segmented choice for a setting with two or more options; the pressed option is lit in cyan, and the lit box slides
 * to the option picked (`ChoiceSwitch`). In a window too narrow for one line the options wrap and each lights in
 * place, with no sliding box.
 */
export function ChoiceGroup<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel={ariaLabel} disabled={disabled} size="sm" />;
}
