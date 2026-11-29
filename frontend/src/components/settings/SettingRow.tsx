import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { usePref } from "../../lib/prefs";
import { Switch } from "../ui/switch";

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
    <section id={id} className={cn("min-w-0 scroll-mt-3", className)}>
      {(title || action) && (
        <div className="flex min-h-6 items-center justify-between gap-3 px-1 pb-1.5">
          {title && <h2 data-settings-heading className="min-w-0 text-[13px] leading-5 font-semibold text-cm-text transition-colors duration-500">{title}</h2>}
          {action}
        </div>
      )}
      {description && <p className="max-w-[68ch] px-1 pb-2 text-xs leading-relaxed text-pretty text-cm-muted">{description}</p>}
      <div className="flex min-w-0 flex-col divide-y divide-cm-border overflow-hidden rounded-xl border border-cm-border bg-cm-contrast/[0.03] [&>*:not([data-setting-row])]:py-3">{children}</div>
    </section>
  );
}

const HELP = "max-w-[68ch] text-xs leading-relaxed text-pretty text-cm-muted";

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
}: {
  label: ReactNode;
  help?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const padding = useRowPadding();
  return (
    <div data-setting-row className={cn("min-w-0 px-4", padding, className)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-6 gap-y-1.5">
        <div className="min-w-0 text-[13px] leading-5 font-medium text-cm-text">{label}</div>
        {children && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>}
      </div>
      {help && <div className={cn("mt-0.5", HELP)}>{help}</div>}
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
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const id = useId();
  const padding = useRowPadding();
  return (
    <div data-setting-row className={cn("flex min-w-0 items-start gap-2.5 px-4", padding, className)}>
      <Switch
        id={id}
        size="sm"
        className="mt-[3px]"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
      />
      <div className="min-w-0">
        <label htmlFor={id} className={cn("text-[13px] leading-5 font-medium text-cm-text", disabled ? "cursor-default" : "cursor-pointer")}>
          {label}
        </label>
        {help && <div className={cn("mt-0.5", HELP)}>{help}</div>}
      </div>
    </div>
  );
}

/** Segmented choice for a setting with two or three options; the pressed option is lit in cyan. */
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
  return (
    <div role="group" aria-label={ariaLabel} className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border surface-field p-0.5">
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className="h-7 cursor-pointer rounded-md px-3 text-xs font-medium text-cm-muted transition-[background-color,color,box-shadow] duration-150 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-cm-cyan/14 aria-pressed:text-cm-cyan aria-pressed:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.3)]"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
