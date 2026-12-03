import { forwardRef } from "react";
import type { IconProps as AppIconProps, IconX } from "@tabler/icons-react";

type AppIcon = typeof IconX;

/**
 * The sidebar and side-panel glyphs: a rounded frame with a filled bar on the panel's side. Drawn here (the icon pack's
 * square-cornered panel icons read poorly at 16 px, the owner's note of 2026-11-29); they take an icon's props, so they
 * stand wherever a pack icon does. Exported through lib/icons.ts as PanelLeft and PanelRight.
 */
function panelIcon(barX: number, name: string): AppIcon {
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color = "currentColor", stroke: _stroke, strokeWidth = 1.5, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.75" y="4.75" width="18.5" height="14.5" rx="4" />
      <rect x={barX} y="7.6" width="3.8" height="8.8" rx="1.4" fill={color} stroke="none" />
    </svg>
  ));
  Icon.displayName = name;
  return Icon as AppIcon;
}

export const PanelLeft = panelIcon(5.6, "PanelLeft");
export const PanelRight = panelIcon(14.6, "PanelRight");
