import { forwardRef } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";

/**
 * The sidebar and side-panel glyphs: a rounded frame with a filled bar on the panel's side. Drawn here (the icon pack's
 * square-cornered panel icons read poorly at 16 px, the owner's note of 2026-11-29); they take an icon's props, so they
 * stand wherever a pack icon does. Exported through lib/icons.ts as PanelLeft and PanelRight.
 */
function panelIcon(barX: number, name: string): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(({ size = 24, color = "currentColor", strokeWidth = 1.5, absoluteStrokeWidth: _absolute, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.75" y="4.75" width="18.5" height="14.5" rx="4" />
      <rect x={barX} y="7.6" width="3.8" height="8.8" rx="1.4" fill={color} stroke="none" />
    </svg>
  ));
  Icon.displayName = name;
  return Icon as LucideIcon;
}

export const PanelLeft = panelIcon(5.6, "PanelLeft");
export const PanelRight = panelIcon(14.6, "PanelRight");
