# CrateMind Design Sync Notes

Target: the Design System artifact "CrateMind — Quiet Void" (`artifact.json`), made 2026-12-03 for the Quiet Void
redesign. The owner keeps two older artifacts beside it as references (the original "CrateMind" design system and a
"CrateMind" copy holding the hand-made redesign); `projectId` is the September claude.ai/design project. Never sync
into those two.

## How this repo builds

- **Root is `frontend/`**, not the git root: run every design-sync command from `frontend/` (the `.gitignore` entries
  are `frontend/.ds-sync/`, `frontend/ds-bundle/`, …).
- **No published package / no `dist/` entry**: synth-entry mode through the barrel `frontend/.ds-entry.ts` (`entry` in
  config). Update it when a component is added, removed or renamed. Default exports are re-exported by name
  (`export { default as X }`): Curve, ElectricBorder, ShinyText, SoftAurora, SpecularButton, MetallicPaint. A named
  re-export of a default export silently gives `undefined` (`[BUNDLE_EXPORT]`).
- **Icons**: `export * as Icons from "./src/lib/icons"` puts the app's icon vocabulary on `window.CrateMind.Icons`
  (a namespace because `AudioWaveform` and `Gauge` are both icon and component names).
- **CSS, fonts and prop types** come from the build: `buildCmd` is `bun run build && node .design-sync/prepare.mjs &&
  ./node_modules/.bin/tsc -p .design-sync/tsconfig.dts.json`. `prepare.mjs` writes `compiled.css` (the build's
  stylesheet without `@font-face`; `cssEntry`), `fonts.css` (gitignored; those rules pointed at `dist/assets/*.woff2`;
  `extraFonts`) and `frontend/index.d.ts` (gitignored; `export * from "./dist/types/.ds-entry"`). The tsc step emits
  declarations for the barrel into `dist/types/`; the converter reads them through that `index.d.ts`, the only place it
  looks for a type entry (the app's `package.json` has no `types`). Without them every `<Name>Props` is
  `[key: string]: unknown`. The entry also exports the sub-parts (DialogContent, Tip, Icons, …): each is `null` in
  `componentSrcMap`, or it becomes a card of its own; add new sub-parts there too. Path aliases (`@/lib/…`) stay
  unresolved in the declarations, so such types print by name (`scale: BandScale`). The fontsource CSS in `node_modules` cannot be used:
  `frontend/node_modules` is a symlink to a build cache on the Panoramix drive, outside the repo, which the converter
  refuses to read.
- **Render checks run in Ego Lite's Chromium** (the owner's choice): pass
  `DS_CHROMIUM_PATH="/Applications/ego lite.app/Contents/MacOS/ego lite"` to `package-validate.mjs`,
  `package-capture.mjs` and `resync.mjs`. Playwright (in `.ds-sync/node_modules`) launches it headless with a throwaway
  profile; no Playwright browser is installed.
- **Unused components** keep a card under the group "Not used in the app": a doc stub per component in
  `.design-sync/docs/` (`docsDir`) with `category: Not used in the app` and a line naming the replacement. Checked by
  imports on 2026-12-03: Alert, Card, EnergyMeter, ScrollArea, ScrollFade, Waveform unused; ElectricBorder only inside
  ElectricFrame. A component the app starts using again loses its stub. Search for imports, not for `<Name ` (a
  multi-line JSX tag hides from a one-line grep: MetallicPaint was wrongly listed unused at first).
- **Left out** (`componentSrcMap: null`): TrackWaveform (fetches from the backend), VuMeter (reads live deck levels),
  and the app-wired components (MiniPlayer, TrackTable, AppShell, Sidebar, …).
- **Guideline**: `../DESIGN.md` ships as `guidelines/DESIGN.md` (`guidelinesGlob`). Its §6–7 (product shapes,
  terminology) predate the taste-profile bands and the current set roles.

## Writing previews

- The card page is white; each cell paints its own ground: `<div data-theme="dark" className="rounded-lg bg-cm-bg p-4
  font-sans text-cm-text">`. At most one `data-theme="light"` cell per component.
- **Only classes the app uses exist** (the artifact has no Tailwind compiler). Arbitrary values and many plain
  utilities are absent (seen missing: `w-48`, `w-56`, `max-w-56`, `max-w-lg`, `mx-2`, `gap-8`, `bg-cm-border`,
  `grid-cols-[…]`). Check with a class scan of the static `className` strings against `compiled.css`, then use inline
  `style` with `var(--cm-*)` tokens. Strings held in consts or ternaries need a manual check.
- **`--color-cm-*` is fixed at the root** (`@theme` maps it to `var(--cm-*)` on `:root`), so a light wrapper changes
  `--cm-*` but not `--color-cm-*`. Components whose colour props default to `var(--color-cm-…)` (Shiny, ShinyText,
  Waveform) need `var(--cm-…)` passed explicitly in a light cell.
- Greek UI copy, as in the app; realistic DJ content.
- **Write stories as `export const Name = () => { … }`**, each after a one-line `/** … */`: the converter copies only
  that form into a component's README as its examples (`export function` stories render but leave the README with no
  examples; lib/emit.mjs imports its own docs.mjs, so a docs.mjs fork cannot change that). Components with a doc stub
  in `.design-sync/docs/` get no examples by design.
- **Overlays** portal to `<body>`: the card is a single cell showing the export `Open` at 760×420
  (`overrides` in config: Dialog, Sheet, Popover, DropdownMenu, ContextMenu, Tooltip). Each story first renders a
  plain ground block (`minHeight: 100vh`, `background: var(--cm-bg)`); a `position: fixed` ground collapses because
  the cell is transformed.
- **A new or changed `overrides` entry needs a full `package-build.mjs`** before `preview-rebuild.mjs` accepts that
  component (`[CONFIG_STALE]`).
- Tooltips: `Tip` opens only under a real hover; the Tooltip card holds `<Tooltip open>` with `TooltipContent`.
  Radix `Tooltip`, PanelToggle, ThemeToggle and ResizeHandle (with `collapse`) need a `TooltipProvider` above them.
- ContextMenu has no `open` prop: its `Open` story dispatches one `contextmenu` event on the row from a `useEffect`.
- ThemeToggle and SpectralOverview follow the app's theme (`<html>`), not the wrapper: they have no light cell.
- Artwork: a numeric seed above 0 is a track id and fetches a cover; previews use string seeds.
- AudioWaveform / SpectralOverview draw into canvases sized by ResizeObserver: give the wrapper a height; their data
  is synthesised inline.
- KeyLabel returns bare text: wrap each in a `<span>` inside a flex row.
- ChoiceSwitch `size="sm"` stretches in a `flex-col` parent: add `items-start`.
- ElectricFrame draws only while `active` (the Dashboard passes hover or focus); BentoSpotlight's glow is set through
  `--glow-intensity/-x/-y`; ScrollArea needs `type="always"`; ScrollFade needs `data-at-bottom="false"`;
  MetallicPaint uses `intro={false}` and an inline SVG data URL with width and height.

## Capture timing (frozen clock)

`package-capture.mjs` freezes the page clock and shoots right after `networkidle` and fonts:
- Motion entrances stay at their first frame: PageTransition's preview forces the settled state with an inline
  `<style>` rule. Any other preview inside a Motion `initial`/`animate` entrance would capture blank the same way.
- AnimatedNumber / MetricCard: pass an `id` / `countId` (0.5 s count) so the count lands before the shot; without one
  the 0.8 s count-up is caught mid-way. `animate={false}` drops the Greek digit grouping.
- Shiny/ShinyText are caught mid-sweep (fine); LoadingLine's 200 ms delay is over by the shot.

## Known render warns

- `[FONT_MISSING] "Iowan Old Style", "Palatino Linotype"`: fallbacks after Literata Variable in `--font-display`;
  Literata ships.
- `[TOKENS_MISSING] --library-panel-width, --library-sidebar-width, --deck, --pad-color, --k`: set inline at runtime.
- Floor-card blank warns are gone: every component has an authored preview.

## Re-sync risks

- Run `buildCmd` before every re-sync: `compiled.css`, `fonts.css` and `dist/types/` must come from the current build
  (font file names carry build hashes; `bun run build` empties `dist/`, so the tsc step runs after it).
- `.ds-entry.ts` must follow component adds, removals, renames and default/named export changes.
- The "Not used in the app" stubs go stale when the app starts or stops using a component: re-check imports.
- Previews hold synthetic data and copy ported from the app (Greek strings, e.g. the BPM sheet's text from
  `BpmAnalysisCard.tsx`); when the app's copy changes, the card keeps the old words until its preview is edited.
- Capture-timing workarounds (PageTransition's settled rule, count-up ids) depend on the harness's frozen clock.
- Ego Lite updates change the Chromium the checks run in (158 on 2026-12-03).
