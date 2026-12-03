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

/**
 * A DJ controller seen from above: the body, two jog wheels and the mixer's two faders between them. The pack has no
 * glyph for one (the top bar showed a plain grid until 2026-12-03). Exported through lib/icons.ts as DjController.
 */
export const DjController = (() => {
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color = "currentColor", stroke: _stroke, strokeWidth = 1.5, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="1.75" y="5.75" width="20.5" height="12.5" rx="3" />
      <circle cx="6.75" cy="12" r="2.6" />
      <circle cx="17.25" cy="12" r="2.6" />
      <path d="M11 9.5v5M13 9.5v5" />
    </svg>
  ));
  Icon.displayName = "DjController";
  return Icon as AppIcon;
})();

export const PanelLeft = panelIcon(5.6, "PanelLeft");
export const PanelRight = panelIcon(14.6, "PanelRight");
