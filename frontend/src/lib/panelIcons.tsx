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
 * A DJ controller, drawn as one of its decks seen from above: the body, the jog wheel with its centre and the pitch
 * fader beside it (the owner's pick of 2026-12-04 from rendered candidates: the first drawing, both jog wheels in a
 * rounded box, read as a cassette). The pack has no glyph for one. Exported through lib/icons.ts as DjController.
 */
export const DjController = (() => {
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color = "currentColor", stroke: _stroke, strokeWidth = 1.5, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.75" y="4.25" width="18.5" height="15.5" rx="3" />
      <circle cx="9.4" cy="12" r="4.3" />
      <circle cx="9.4" cy="12" r="1" fill={color} stroke="none" />
      <path d="M17.7 8v8" strokeWidth={1} />
      <path d="M16.6 10.4h2.2" strokeWidth={1.9} />
    </svg>
  ));
  Icon.displayName = "DjController";
  return Icon as AppIcon;
})();

/**
 * «Ενεργό set δίπλα στα Αρχεία»: the panel glyphs' frame split down the middle, with three set rows in the right pane.
 * Exported through lib/icons.ts as SplitView.
 */
export const SplitView = (() => {
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color = "currentColor", stroke: _stroke, strokeWidth = 1.5, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.75" y="4.75" width="18.5" height="14.5" rx="4" />
      <path d="M12.75 4.75v14.5" />
      <path d="M15.5 9.25h3M15.5 12h3M15.5 14.75h3" />
    </svg>
  ));
  Icon.displayName = "SplitView";
  return Icon as AppIcon;
})();

export const PanelLeft = panelIcon(5.6, "PanelLeft");
export const PanelRight = panelIcon(14.6, "PanelRight");
