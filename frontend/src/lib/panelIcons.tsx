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

/**
 * «Ηλιακό Φως» in the theme switch: a psychedelic sun, the owner's ask of 2026-12-10 ("a sun that is psyish - set in
 * cyan, chartreuse icon with white outlines"): eight wavy rays alternating cyan and chartreuse round a chartreuse disc
 * with a cyan spiral, every shape outlined in white. Its colours are its own and fixed in both themes (it ignores `color`). Exported through
 * lib/icons.ts as PsySun.
 */
export const PsySun = (() => {
  const CYAN = "#2fd9f2", LIME = "#b6f23a";
  const rays = Array.from({ length: 8 }, (_, i) => i * 45);
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color: _color, stroke: _stroke, strokeWidth: _width, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" strokeLinejoin="round" strokeLinecap="round" {...props}>
      {rays.map((angle, i) => (
        <path key={angle} transform={`rotate(${angle} 12 12)`} d="M10.4 6.1C10 4.3 13.1 3.7 12.3.8 14.7 2.7 13.8 4.7 13.6 6.1z"
          fill={i % 2 ? LIME : CYAN} stroke="white" strokeWidth={0.7} />
      ))}
      <circle cx="12" cy="12" r="5.3" fill={LIME} stroke="white" strokeWidth={1} />
      <path d="M12 12c0-.8 1-1 1.5-.3.7.9-.2 2.2-1.4 2.2-1.6 0-2.4-1.8-1.6-3.2 1-1.8 3.7-1.8 4.7 0" fill="none" stroke={CYAN} strokeWidth={1.4} />
    </svg>
  ));
  Icon.displayName = "PsySun";
  return Icon as AppIcon;
})();

/**
 * «Σύστημα» in the theme switch: a circle half dark, half light, outlined. Its fills are its own (it ignores `color`).
 * Exported through lib/icons.ts as SystemTheme.
 */
export const SystemTheme = (() => {
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color: _color, stroke: _stroke, strokeWidth: _width, title: _title, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" {...props}>
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="#15161b" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="#eef0f4" />
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="var(--cm-cyan)" strokeWidth={1.4} />
    </svg>
  ));
  Icon.displayName = "SystemTheme";
  return Icon as AppIcon;
})();
