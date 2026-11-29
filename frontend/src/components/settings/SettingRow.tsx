import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { usePref } from "../../lib/prefs";
import { Switch } from "../ui/switch";

/**
 * A group of settings in the Settings window: a small bold heading with a hairline running to the right edge, an
 * optional line under it, then its rows. No card of its own: the window is the surface. Rows indent 16 px under the
 * heading (`px-4`), and so do free paragraphs passed as children.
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
        <div className="flex min-h-6 items-center gap-3 pb-1">
          {title && <h2 data-settings-heading className="shrink-0 text-[13px] leading-5 font-semibold text-cm-text transition-colors duration-500">{title}</h2>}
          <span aria-hidden className="h-px min-w-4 flex-1 bg-cm-border" />
          {action}
        </div>
      )}
      {description && <p className="max-w-[68ch] px-4 pb-1 text-xs leading-relaxed text-pretty text-cm-muted">{description}</p>}
      <div className="flex min-w-0 flex-col">{children}</div>
    </section>
  );
}

const HELP = "max-w-[68ch] text-xs leading-relaxed text-pretty text-cm-muted";

function useRowPadding() {
  const [density] = usePref("density");
  return density === "compact" ? "py-1" : "py-1.5";
}

/** One setting, djay-style: its label, then its control on the same line (wrapping under it when narrow), help below. */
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
    <div className={cn("min-w-0 px-4", padding, className)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 text-[13px] leading-5 text-cm-text">{label}</div>
        {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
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
    <div className={cn("flex min-w-0 items-start gap-2.5 px-4", padding, className)}>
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
        <label htmlFor={id} className={cn("text-[13px] leading-5 text-cm-text", disabled ? "cursor-default" : "cursor-pointer")}>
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
