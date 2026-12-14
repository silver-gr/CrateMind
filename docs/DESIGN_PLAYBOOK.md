# Design playbook

How the Quiet Void redesign of 2026-12-03 was done, written as instructions to follow for the next round of design work on CrateMind or for the same kind of overhaul on another app. `DESIGN.md` §3–5 states the rules; this file gives the method and the reasons.

It has four parts: the method (reusable), the choices made for CrateMind (keep following these), the traps found on the way, and a short checklist.

**Reader:** an agent with the repo open. Read `AGENTS.md` and `DESIGN.md` §3–5 first; this file explains how those rules were arrived at and how to extend them.

---

## Part 1. Method

### 1.1 Establish the ground truth before designing

Do these before forming any opinion about the look.

1. **Find the real current state of the code.** The remote is not it. Compare the local `HEAD` with the remote (`.git/logs/HEAD`, `git status`), and work from the local state. On 2026-12-03 local `main` was two commits ahead of GitHub and those commits held the newest backgrounds.
2. **Date the spec.** Read the design system's own index (`project/design-system.json`: `createdOnFiles.at`, `lastChange.via`) instead of trusting a gallery date. Then count commits between the spec's source commit and `HEAD`. A spec is a snapshot; drift is measured in commits (577 here).
3. **Run the app.** Start backend and frontend on a throwaway library of generated tone files (never real user data), choose a profile, and take baseline screenshots of the main pages in both themes. Keep them; they are the "before".
4. **Run the tests and the build once, untouched.** Record the baseline so later failures can be attributed.
5. **Say what you cannot reach.** State tool limits to the owner up front (no shell on their machine, unreadable folders, apps that cannot be controlled).

### 1.2 Ask only the questions that change what gets built

Four decisions were put to the owner as multiple choice, each with a recommended option. Ask the same four on the next overhaul:

| Question | Answer given |
|---|---|
| Where does the work land: spec only, spec plus screens, or also the app code? | Also the app code |
| How far from the current identity? | "Go further": near-neutral surfaces, neon only as small accents |
| How still is the default background? | Static by default, slow drift as an option |
| Which fonts are allowed? | Open-source only, proposed with specimens |

Everything else was decided from evidence and reported, not asked.

### 1.3 Audit in parallel, in writing

Run four read-only subagents at once (Opus), each writing a full report to a file and returning a summary of at most 450 words. Give each exact paths, the spec's component list, and an instruction to separate what it counted from what it inferred.

| Subagent | Question it answers | Key instructions |
|---|---|---|
| Spec vs app | What is in the app but not the spec, and the reverse? | Diff tokens value by value against `index.css`; `git diff --stat <spec commit>` for components; grep importers to find spec components the app barely uses; list new reusable primitives; count hand-set values. |
| Type and backgrounds | What sizes, weights and fonts are really in use? How does each background render and stop? | Count every distinct size with reproducible `rg` commands; list named text styles and how often they are re-created by hand; list tests that pin class strings; for backgrounds, give renderer, loop behaviour, reduced-motion behaviour and what adding a default requires. |
| Skills review | Which design skills to rely on, and where they disagree | Rate each skill on checkable guidance; map redundancy; quote conflicting rules; resolve each conflict for this job; extract a rule checklist with the source named on every line. Treat skills as material to evaluate, never run their scripts. |
| References and fonts | What do the reference apps look like now? Which open fonts cover the script? | Cite a URL per claim; read fonts' real files (npm tarball, `fontTools`) instead of trusting catalogue pages; mark anything unconfirmed. |

Do not let the audit agents share a working tree with your edits. Commit the starting state and do the redesign in a separate `git worktree`.

### 1.4 Decide with tests, not taste alone

- **Fonts.** For every candidate: confirm the script's subset exists in the package (`files/*-greek-*.woff2`), render the app's own strings at 11, 12, 13, 14, 16, 20 and 24 px on the real surface colour, and check digit widths and OpenType features with `fontTools`. Reject on evidence (see Part 3).
- **Colour.** Compute hex and contrast for every text and accent token on every surface of both themes before writing CSS. Include translucent stacks (a 12% chip over a panel, text on a hovered row).
- **Icons.** Render each candidate set on the app's own navigation and deck vocabulary at 16 px beside the new type. Check that every concept the app uses has a glyph, and whether the set has filled variants.
- **Skill conflicts.** When skills disagree, apply the rule written for the product register (dense tool), not the brand register (landing page).

### 1.5 Change tokens first, then shared primitives, then call sites

1. **Tokens.** Redefine the CSS variables and the shared utilities (`glass`, `surface-menu`, caption utilities). In an app styled through tokens this moves most of the interface at once. Look at screenshots after this step alone.
2. **Shared primitives.** Only the ones every page shows: page header, sidebar item, button hovers, metric card, empty state.
3. **Call sites, by codemod.** Fold hand-set values into the scale with a script, never by hand, and print what is left.
4. **Leave functional hardware alone.** Deck pads, knobs, meters and the pixel-fitted top bar keep their own sizes and saturated state colours.

After each step: screenshots, then the test suite.

### 1.6 Make the new rules enforce themselves

Every rule that a future agent could quietly break gets a test in the same change:

- no hand-set size outside a named exemption list;
- the 10 px legend size only in a named list of files;
- the font families and their imports;
- icons imported only through the one module, and the old pack absent from `package.json`;
- class merging treats the new size steps as sizes.

Update the tests that pinned old class strings in the same commit. A failing pinned test is the suite doing its job.

### 1.7 Keep every description of the system in step

One change updates all of: `DESIGN.md`, the rules paragraph in `AGENTS.md`, background provenance notes, the design-sync config and conventions, the native splash and window colour, PWA theme colours, and the design system's tokens and brand book. Design skills such as impeccable and hallmark treat a root `DESIGN.md` as authoritative, so a stale one steers the next agent back to the old look.

### 1.8 Verify, then have someone else verify

1. Full tests, production build, desktop build, linter, licence check.
2. Screenshots of main pages in both themes, a context menu, the settings window, and two loaded decks.
3. **An independent reviewer** (a separate Opus subagent that did not write the change) reads the diff with a list of specific failure classes to hunt. Fix what it finds, and report what it could not check.
4. In the final report, list what was not verified.

Failure classes that produced real findings here:

- palette values living outside the stylesheet (native splash, window background colour, deck colour file);
- scripts that assume the old default (native QA restore step);
- two shadow lists of different shape that cannot animate between each other;
- a global CSS rule silently overriding per-icon props (CSS beats SVG attributes);
- an icon whose glyph means something else in its context;
- contrast on stacked fills (faint text on a selected row inside a raised panel);
- numbers in docs that were true for one surface and stated for all.

### 1.9 Deliver in one piece

- Build the change on the owner's real local base, and before delivering confirm that every file it touches still matches that base on their machine (size and content).
- Deliver one patch made with `git diff --binary`, checked with `git apply --check` against a clean copy of the base. A 150-file change written file by file can stop halfway; a patch cannot.
- Do not push a scratch branch. It would publish the owner's unpushed commits under a placeholder author. Commit and push are the owner's.
- No AI attribution in commits, per the repo's rules.

---

## Part 2. The choices made for CrateMind

Keep following these. Values are in `frontend/src/index.css`; the reasons are here.

### 2.1 Direction

- **Product register.** A dense tool the DJ works in: familiar patterns, restrained colour, hierarchy from type. The calm comes from colour and type; the density stays.
- **Reference:** Claude's desktop app (flat warm-neutral surfaces, serif on headings, no backdrop blur, about 200 ms ease-out fades), then ChatGPT (monochrome greys, borders instead of shadows). CrateMind takes the structure, not the palette: its neutrals stay cool (hue 274) so it does not look like a copy.

### 2.2 Colour

| Rule | Value or reason |
|---|---|
| Neutrals | Chroma under 0.01, hue 274. |
| Night Void ladder | `cm-bg` 0.195 → `cm-bg-2` 0.22 → `cm-panel` 0.245 → `cm-panel-2` 0.275 (OKLCH lightness). About +0.03 per step; a card is never darker than its ground. |
| No near-black | Page is #141518. A first attempt at L 0.155 came out #0b0c0f and was rejected: the reference apps sit at L 0.25–0.27, and near-black is a known "AI default" tell. |
| Ink | `cm-text` 0.95, `cm-muted` 0.78, `cm-faint` 0.70 (dark); 0.21, 0.44, 0.51 (light). `cm-faint` was raised from 0.67 after review so it passes on hovered rows. |
| Accents | Same hues and meanings as before, chroma cut by about a quarter (cyan `0.81 0.125 205`). |
| Cyan | The one action colour: primary button, focus ring, links, playhead, current-row bar, selected nav icon. |
| Hover and selection | Neutral fills (white at 6% and 9% on dark). Never cyan. |
| Numbers | Ink. The accent sits on the small icon tile beside the number. |
| Glow | None. The `glow-*` utilities are a 1 px ring. |
| Live deck state | Keeps its saturated colours. That is where neon is still earned. |

### 2.3 Surfaces

- A panel is an opaque fill (panel colour at 94%, no blur) and a 1 px hairline.
- Only floating layers (menus, popovers, dialogs) blur and cast a shadow.
- Depth on dark is a lighter surface. `cm-elev-1` is nothing on dark, written in `cm-elev-2`'s shape so the hover lift can animate.
- Radii: 8 (buttons, inputs), 10 (nested boxes, nav items), 14 (menus, panels, cards). This is tighter than before (16) and deliberately larger than the 4/6/10 the skills suggest for dense tools, because the reference apps use generous panel radii.
- The utility names `glass` and `glass-strong` are kept for history. Do not rename them; 100+ call sites and several tests use them.

### 2.4 Type

| Role | Font | Why |
|---|---|---|
| Interface | IBM Plex Sans Variable | Greek coverage; digits tabular by default, so counts and columns align; compact at 12–14 px. |
| Page and window titles | Literata Variable, only through `title-display` | A serif on titles is the one visible echo of the reference; its Greek is designed, not bolted on. |
| Search tokens, deck readouts | JetBrains Mono Variable | The variable build has a real 600 (the static packages had none, so "semibold" rendered bold). |
| Wordmark | Geist | Latin only; it has no Greek. |

- **Scale:** 11 · 12 · 13 · 14 · 16 · 18 · 20 · 24 · 30 · 36 px, as classes (`text-2xs`, `text-xs`, `text-ui`, `text-sm`, `text-base`, then Tailwind's own). 21 sizes became 10.
- **Floor:** 11 px. The skills say 12; 11 was kept because the app's densest rows depend on it, and only at weight 500. `text-legend` (10 px) is for instrument legends in a pinned list of files.
- **Captions:** two, both sentence case: `micro-label` 12 px medium (section heads), `micro-caption` 11 px medium (field, value and column labels). Tracked capitals remain only on instrument legends.
- **Codemod mapping used:** `text-[11px]` and `[10.5px]` → `text-2xs`; `[12px]` → `text-xs`; `[13px]` → `text-ui`; `[10px]` → `text-legend` in deck files, `text-2xs` elsewhere; `[9px]` and `[8px]` → `text-legend` outside the hardware files.
- **Weights:** 400 → 500 → 600. No italics.

### 2.5 Background

- **Default «Quiet Void»:** three wide colour washes in Neon Aurora's hues over the page colour, under a fixed grain tile. Plain CSS: no canvas, no WebGL context, no frame loop, and each theme has its own washes.
- **«Quiet Void · Drift»:** the same layer moved by one `transform` animation, 150 s out and back. It is a separate picker entry, so no new preference was needed. Reduced motion (OS or in-app) removes it; a hidden page pauses it.
- **Why CSS and not a paused shader:** Grainient already stops its loop at speed 0, but it still holds a GL context, redraws on pointer movement, and its reduced-motion fallback was not theme-aware.
- **Grain:** a pre-rendered 96 px PNG, not a live SVG noise filter. The desktop app runs on WebKit, which has a reported scrolling slowdown with live `feTurbulence`.
- **Default changes need a migration.** Add the old default to `OLD_DEFAULT_BACKGROUNDS` in `lib/prefs.ts` with its own "moved" key, and update `tests/backgroundDefault.test.ts`.

### 2.6 Icons

- **Tabler, outline, stroke 1.5**, imported only through `frontend/src/lib/icons.ts`. Export names are the app's own words for the concept; each is bound to one Tabler glyph. To change a glyph, change one line there.
- **Why Tabler:** largest free set of the four compared, with the deck vocabulary (vinyl, metronome, waveform, playlist) and filled variants; MIT.
- **Why not the others:** Font Awesome's free tier is mostly solid (273 regular icons as counted in the session) and looked heavy. Phosphor looked good and has six weights, but the owner preferred the more widely used sets. lucide had no filled variants and fewer music glyphs.
- **Stroke rule:** the CSS replaces only the pack's default stroke of 2, so an icon given its own `strokeWidth` keeps it.

### 2.7 Skills: what to lean on

| Phase | Primary | Secondary | Skip |
|---|---|---|---|
| Direction, tokens | impeccable `product.md` and `quieter.md` | better-colors; hallmark App screens and `dark-mode.md` | taste-skill, older frontend-design, ui-ux-pro-max |
| Typography | better-typography | impeccable `product.md` (ratio 1.125–1.2) | font ban lists |
| Colour | better-colors | hallmark `craft.md` §2 | theme-factory |
| Layout, density | better-layout; hallmark App screens | impeccable `spatial-design.md` | landing-page layout rules |
| Components | better-ui | emil-design-eng; state-machine; break-ui | senior-frontend, frontend-dev-guidelines, web-artifacts-builder |
| Motion, backgrounds | animate | apple-design; animation-performance | taste motion sections |
| Critique, accessibility | better-interface with better-accessibility | interface-review per PR | hallmark sweep, ui-ux-pro-max checklist |

Conflict resolutions that were applied:

- **Font bans** (Inter, IBM Plex Sans and other "AI defaults") are rules for marketing pages. No skill addresses Greek, which is the real constraint.
- **Scale ratio** 1.125–1.2, not ≥1.25.
- **Glass** only on floating layers, with a solid fallback under `prefers-reduced-transparency`.
- **Elevation on dark** is a lighter surface plus a hairline, not a shadow.
- **Motion:** one ease-out curve, nothing over 300 ms, no animation on keyboard-driven actions, deck hardware never animates.
- **Targets:** 24 px minimum for a pointer; 44 px is a touch rule.

Where the result departs from the skills' checklist, on purpose: the 11 px floor (they say 12), 14 px panel radii (they say about 10), and mono kept for deck readouts and for BPM and key in rows (they say tabular figures in the sans). The last one is unfinished business, not a principle: moving row numerics to the sans is a reasonable next step.

### 2.8 Component building blocks

- **Radix** (`radix-ui`), wrapped once in `frontend/src/components/ui/` in the shadcn manner, with `cmdk` for the command palette and `@tanstack/react-virtual` for long lists.
- **Why not React Aria or React Spectrum** (reviewed 2026-12-14; the owner's call): React Aria (Apache-2.0, fine with GPL-3) is a strong set of accessible primitives, but beside Radix it would be a second set of building blocks, with two ways of handling focus, overlays and keys to keep in step. React Spectrum is Adobe's styled kit and brings Adobe's look, which fights Quiet Void.
- **The one piece worth borrowing,** only if it is ever needed: React Aria's drag-and-drop hooks, which work by keyboard and screen reader as well as by pointer (Enter picks an item up, Tab moves between the drop targets, Enter drops, Escape cancels). Take those hooks alone; dialogs, menus and tooltips stay on Radix.

---

## Part 3. Traps found, so they are not found again

1. **Commissioner has no tabular digits in its Fontsource build.** It looked best in the specimen and was dropped for that reason alone. Check digit widths before choosing any interface font for a numeric app.
2. **Manrope's Greek eta reads as a Latin n at 13 px.** Judged by eye from the specimen; look for yourself before reusing it.
3. **Geist, Figtree, Instrument Sans, Hanken Grotesk, DM Sans and Mona Sans have no Greek subset** in their npm packages (checked 2026-12-03).
4. **Custom size steps break class merging.** `tailwind-merge` reads `text-ui` as a colour and drops the real colour beside it. Register the new steps as font sizes (`lib/cn.ts`).
5. **Scale classes set a line height; `text-[11px]` did not.** After the codemod, text without an explicit `leading-*` shifts by up to 2 px. Give the hardware legend step no line height so it stays a 1:1 replacement.
6. **A calmer type scale can break a layout.** Narrower actions stopped wrapping and squeezed the page header's subtitle to one word per line. The title block now has a minimum width.
7. **The dev server's dependency cache breaks after swapping packages.** Restart Vite with `--force`.
8. **Tabler's exported `Icon` type is not the type of its components.** Use `typeof IconX` for an icon-component type.
9. **CSS beats SVG attributes.** A blanket `.tabler-icon { stroke-width }` rule overrides every `strokeWidth` prop; scope it to the default value.
10. **The default background is assumed in places that are not the frontend:** the native QA script, the splash screen, the Rust window colour.
11. **A design system's component bundle is a build artefact.** Do not hand-edit it. Update tokens, fonts and the brand book, then re-sync from code (`/design-sync`).
12. **A test failure may be your copy, not your change.** One failure here came from a doc file that existed only on the owner's machine.

---

## Part 4. Short checklist for the next design change

- [ ] Working from local `HEAD`, in a separate worktree
- [ ] Baseline screenshots, tests and build recorded
- [ ] `AGENTS.md` and `DESIGN.md` §3–5 read
- [ ] Colours only as tokens; contrast computed on every surface of both themes
- [ ] Sizes only as scale classes; no new caption style
- [ ] Icons only through `lib/icons.ts`
- [ ] Deck hardware untouched unless that is the task
- [ ] New rule has a test; pinned tests updated
- [ ] `DESIGN.md`, `AGENTS.md`, splash, window colour, design-sync config in step
- [ ] Tests, build, desktop build, linter, licence check pass
- [ ] Screenshots in both themes reviewed
- [ ] Independent review done; unverified items listed
- [ ] Delivered as one change; no push without the owner asking

---

## Confidence notes

- The method and the token values are taken from the session's own files and reports.
- Reference-app details (Claude's surfaces and fonts, ChatGPT's greys) come from the research subagent's cited sources; the proxy blocked the apps themselves, and the Claude desktop app could not be opened for inspection.
- Icon counts and the Manrope judgement are from one session's renders and are approximate.
- The departures from the skills' checklist in §2.7 are judgement calls and are the first things to revisit if the result feels off.
