import type { ComponentType, ReactNode } from "react";
import { cn } from "../../lib/cn";
import type { ChipTone } from "../../lib/queryChips";
import { TEXT } from "../../lib/tones";
import { SOLID } from "./StatusBadge";
import { Tip } from "./tooltip";

export function ChoicePill({ children, tone, icon: Icon, pressed, onClick, title, className }: {
  children: ReactNode;
  tone: ChipTone;
  icon: ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>;
  pressed: boolean;
  onClick: () => void;
  title?: string;
  className?: string;
}) {
  return (
    <Tip text={title}>
      <button
        type="button"
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[5px] border px-1.5 text-ui font-bold leading-[22px]",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cm-cyan",
          pressed ? [SOLID[tone], "border-transparent text-black/85 light:text-white"]
            : ["border-current/25 bg-transparent hover:bg-current/12", TEXT[tone]],
          className,
        )}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
        {children}
      </button>
    </Tip>
  );
}
