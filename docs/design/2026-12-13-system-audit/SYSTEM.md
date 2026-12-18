# CrateMind · Design system 2 proposal

[Visual specimen](index.html) · [Audit and evidence](README.md) · [Candidate tokens](proposal.css)

**Recommended direction.** Evaluate a flatter working surface in Design Lab after the correctness fixes land. The visual choices here are proposals. Existing user choices remain the starting point for anyone upgrading. There is no dependency, data-model or player-engine change in this plan.

**Supported screens (the owner, 2026-12-13).** The minimum supported resolution is 1920 × 1080, or a MacBook's own screen at its default scaling. Design and test for a window of 1440 × 900 points and larger. A smaller window still opens and must stay usable enough to resize, but nothing below 1440 × 900 is promised; 1366 × 768 and 1024 × 768 are not supported targets.

## What changes on screen

**Library.** The first thing to read is a title, then its artist, BPM and key. Status has a familiar color and label. Search, filters, split and action count have a reserved place. A quiet one-pixel divider separates rows. The selected track has a firm edge. The current deck is identified separately by letter and color. The inspector starts with title, audition and A/B loading. Secondary analysis and artwork follow. An unavailable value says why.

**Rating.** Place the current title, transport, progress, Next and the primary rating choices together. Reserve a waveform area only when a waveform exists or is pending. Put queue management and optional fields after the primary task in visual and keyboard order. Allow rapid DJ writes with feedback. Mark manually saved Therapy changes immediately.

**Sets.** Keep drag handles, row positions, play cover and keyboard reordering. Align tempo, key and duration. Use short, unboxed text for ordinary transition deltas. A warning keeps an icon and explanatory text. A control gets a visible affordance and a predictable position. Group set menu, analysis and mix actions in a reserved header or action rail. Keep the key visible on hover and focus.

**Performance.** Maintain the A/B convention, mirrored mixer, physical controller mapping, pitch geometry, cues, record state, key colors, beat grid and meter bands. Treat the live audio display as a separate domain. Polish the frame around it. Audition, selection and deck assignment remain distinct operations.

**Brand.** Retain the CrateMind mark, static background options and wordmark. Keep their expressive treatment in onboarding, About, release history and empty spaces. In the proposed work preset, place a solid canvas under lists, data, charts and inputs. Preserve the existing animated look as a choice. Use the existing open-source fonts and outlined icon vocabulary.

## Foundations

### Colors and state

[proposal.css](proposal.css) is the scoped, runnable specimen palette. The sRGB values make it easy to inspect the proposed pairs offline. In production, expose semantic roles above the existing OKLCH tokens, reuse a current value where it meets the target and document each deliberate difference. Keep the canvas values in sync with browser, PWA and native startup. Avoid a second theme engine.

| Role in the sample | Night | Solar | Production starting point and rule |
|---|---|---|---|
| Canvas / rail | #141518 / #191B20 | #F2F3F6 / #F6F7F9 | `--cm-bg` / `--cm-bg-2`. Keep work lanes solid. |
| Panel / raised / well | #202329 / #292C34 / #17191E | #FFFFFF / #FFFFFF / #EBEEF3 | `--cm-panel` / `--cm-panel-2` / `--cm-well`. Draw a boundary when two light surfaces meet. |
| Divider / required boundary | #393D46 / #818B9B | #D9DFE6 / #738092 | A decorative rule may be quiet. Required control outlines use the stronger edge. |
| Primary / secondary / quiet text | #F1F3F6 / #C2C8D1 / #A7B0BE | #1B2230 / #414C5F / #515E70 | `text` / `muted` / `faint`. No opacity reduction on metadata. |
| Hover / selected / open row | #282C33 / #313741 / #1C363F | #EDF1F5 / #DFE5ED / #DAEEF4 | Use separate row tokens. The open track carries a 2 px action edge. Multi-selection adds a check and count. Hover never replaces selection. |
| Action / foreground / focus | #56D8E9 / #101D22 / #73E2F1 | #006782 / #FFFFFF / #006986 | Map primary, links and focus separately. Keep focus distinct from an open-row edge. |
| Danger / foreground | #FF939A / #301014 | #AA263D / #FFFFFF | Dedicated pair for solid destructive actions. Keep a verb and reason. |
| Success / attention / information / depth | #B4E480 / #FFD182 / #8FC1FF / #CAA9FF | #346311 / #794600 / #1656A6 / #693BA9 | Pair text or icons with color. Keep approval cyan, BANGER chartreuse, testing blue and avoid rose through `STATUS_LOOK`. Keep existing role and instrument semantics. |

**Calculated minima for the proposal.** Evaluate the eight solid grounds canvas, rail, panel, raised, well, hover, selected and open. Using unrounded sRGB relative luminance, quiet text reaches **5.47 / 5.20**, action text **7.07 / 5.08**, focus **7.91 / 4.92** and the required boundary **3.48 / 3.17**. The foreground on solid action reaches **10.15 / 6.44** and on danger **8.18 / 6.88**. The divider is decorative. These estimates do not certify rendered translucency, deck palettes, state combinations or focus over a solid button. Use a contrasting gap on filled controls. The [visual review](index.html#colors) recalculates the pairs from CSS.

### Type, geometry and motion

| Job | Proposed contract |
|---|---|
| Work text | IBM Plex Sans Variable. Main row title 14/20 medium, artist and remix 12/16 regular, dense values 13/20 medium, section 16/24 semibold, body/control 14/20. Weight 700 only for short status or critical readouts. |
| Labels and display | 12/16 medium for working captions. Keep 11/16 for secondary keys and compact metadata. 10 px only in existing hardware exceptions. Retain Literata 18/24 or 20/28 for window/page titles. Geist only for the Latin wordmark. Use sentence case and keep Greek accents. |
| Technical values | Tabular numbers for columns, JetBrains Mono for BPM, key, time, typed query tokens and keycaps. Right-align comparable numbers. Give unavailable, zero, pending and unmeasured different text. |
| Spacing | 4 px base. 2 and 6 for tight icon pairs, 8 between related items, 12 inside dense rows, 16 panel padding, 20 vertical and 24 horizontal page insets. One surrounding panel per group. No nested shadow for each row. |
| Shape and depth | 5 px data badge, 8 control, 10 nested group, 14 outer panel/dialog. Fully round only where the shape signals a pill, meter or hardware control. Use fill at rest, one separator for siblings, shadow for menus and windows. Keep `glass` utility aliases during migration. |
| Controls | 24 / 32 / 36 / 40 px for xs / sm / default / lg. Preserve the 28 px scrub option and calibrated hardware. Tabler outlines through `lib/icons.ts`, 16 px at stroke 1.5 by default. Label icon-only controls and expose the same explanation on keyboard focus. |
| Focus | A 3 px outer ring with a contrasting gap, or 2 px inside a clipped row plus a persistent focus cue. Test against each adjacent state at 3 to 1. Design for at least 24 × 24 CSS px pointer targets, 32–40 for frequently used actions. Check actual padding and spacing exceptions individually. |
| Motion | 120 ms tint, 180 ms panel transition, up to 240 ms dialog entrance. No geometric hover shift on dense controls. Disable nonessential motion if the OS or app requests it. Changes of value, transport and meters remain immediate. No idle animation loop in the proposed data surface. |
| Forced appearance | System follows OS before first paint. Resolve reduced transparency after platform material. Use system colors and explicit borders for forced colors. Preserve accessible names and live state without an animated cue. |

### Layout and density

Work from measured container space. Reuse `splitRoom`, `tableRowHeight`, `pageRail` and existing panel preferences. Avoid adding another persisted width map.

| Situation | Layout decision | Acceptance |
|---|---|---|
| Open comparison | Opt-in «Προσαρμογή» uses a compact identity group, then BPM and key, followed by status and additional available columns. «Οι στήλες μου» returns exactly to saved settings. | A 516 px table can fit a 260 px title, 64 BPM, 64 key and 122 status with 6 px spare including the gutter. Where a label exceeds its allowance, move status to detail or allow more space. Keep an accessible full name. |
| Width below 516 | Keep title, tempo and key in one row while they fit. At less than 388 px, use a second metadata line or open a dedicated list. | Retain sort, grouping, scroll, row height, split choice, shared widths and per-profile visibility in each column set. A custom manual layout stays available. |
| Split requested | Measure the page after nav and rails. At ≥1040 px keep the 560/480 rule. Below it, offer «Απόκρυψη στοιχείων και άνοιγμα set» when folding the inspector would help. Otherwise offer the full destination. | At 1039/1040/1041 px the control communicates actual visibility. Restore the inspector and dirty draft on exit. Only a visible tagging split suppresses play logging. |
| Idle player | Separate 48 px shell state with a drop target and visible expand control when neither deck is loaded. Keep the 136 px single-player minimum for expanded mode. A/B loading expands to the saved working size without remounting. | Recover 122 px versus the observed 170 px. Keep existing size choices and an always-expanded option. Test drop, keyboard, controller and rescue restoration. |
| Loaded player | Keep the 240–340 px two-deck base bounds and 262 px default. Budget another 36 px for the optional quick-rating row, up to 376 px total. Reduce optional wave height before reducing the working list. Reserve at least the existing 240 px working budget where feasible. | At minimum height with optional strips, switch to a dedicated deck/list view if neither fits. Never compress or hide REC, deck ownership or essential transport. |
| Type scaling | Preserve the 44/52/64 px row choices and 0.92/1/1.12/1.25 type factors. Minimum row = ceiling of scaled 36 px text plus 8. Keep the separate 40 px candidate variant. | All 12 combinations retain two lines, aligned header, correct virtual offsets and keyboard reveal. Test long accented Greek, mixed Latin and numeric labels. |

### Feedback and editing

Keep this order of decisions in the owning screen. Reuse `LoadingLine`, `EmptyState`, `StatusMark`, `translateApiError` and existing toasts. Begin with a shared behavior contract and only extract repeated rendering after the first two migrations.

| State | Visible outcome | Guard |
|---|---|---|
| Initial or refreshing | Delayed loading message, or prior rows with «Ενημέρωση…» | Mark the region busy. Keep focus stable. Do not flash an empty result. |
| Verified empty / filtered out | «Κενή συλλογή» with setup, or «Κανένα αποτέλεσμα» with clear filters | Require a successful total and the correct active scope. |
| Partial or stale | «Ορισμένες μετρήσεις δεν είναι διαθέσιμες» with retry | Do not derive percentages from missing inputs. Keep the last complete result explicitly dated or labeled. |
| Failed | Specific Greek reason, one «Δοκιμή ξανά» | No contradictory count, success, or selection prompt. Do not start a second job on retrying a status read. |
| Running / complete | «Ο έλεγχος συνεχίζεται» until terminal confirmation | One announcement per outcome. Persistent issues stay near the relevant control. |
| Dirty / saving / failed save | «Μη αποθηκευμένες αλλαγές», «Αποθήκευση…», or «Η αποθήκευση απέτυχε» | Retain touched fields across selection. Keep the explicit Save model. Show the pending track’s identity, prevent stale responses from clearing newer changes, and offer retry or discard. |
| Unavailable | Distinguish remote-only, missing file, unavailable disk and unresolved identity | Keep the local-first promise. No speculative writes, automatic deletion or source tagging. |

### Reuse contracts

1. **Buttons and fields.** Extend `ui/button`, `input`, `SearchField` and `SettingRow`. One emphasized action per task group. Use a real button or link for the primary action, with sibling secondary controls. Pair label, help and error IDs. Let Escape clear search, then dismiss the top layer.
2. **Data.** Keep `TrackTable` and `SetTimeline` as specialized structures. A passive value, a toggle, a filter and an editable rating have different names, focus behavior and shapes. Consolidate color recipes in `roleLook`, `tones` and `StatusBadge`. Retain `BandMeter`’s scale and use an explicit unrated state.
3. **Overlays.** Keep Radix, `DialogContent` and existing drawers. Capture an opener, focus inside, contain modal Tab, restore to a connected opener or a logical next destination. A nonmodal drawer must allow a predictable return to the table. Preserve native drag regions.
4. **Navigation.** Extend current route and capability metadata with page, drawer, panel or dialog intent. Use it for visible navigation, command palette, shortcuts and native menus. Preserve query and history where valid. Keep hidden cached views inert. Keep page-level errors inside the page boundary.
5. **Hardware.** Keep `PlayerProvider` and `AppShell` mounted. Reuse existing deck timing, transport, waveform, MIDI, pitch and analysis APIs. Preserve data colors and the existing Space ownership rules. Require explicit regression evidence before changing any of them.

## Delivery plan

Each row is a separately reviewable change. Effort is relative. M crosses a small component family. L spans shell or workflow integration. P0 and P1 behavior fixes can ship on the current visual system.

| Order | Work and ownership | Depends on | Exit test |
|---|---|---|---|
| 0 · M | QA and frontend. Freeze synthetic baselines, repair measurement fixtures, add a failure switch for count/list requests and a focused regression for draft loss. Record real source revision and build mode. | None | Reproduce F01–F05 with no live paths. Old malformed sections remain a negative case. |
| 1A · M | Library editor. F01 draft lifecycle across selection, rail, profile and save races. | 0 | A → B → A retains unsaved edits. Failed and concurrent saves are recoverable. Discard affects only its track. |
| 1B · M | Data views. F02/F03 distinguish failed, unknown, stale, pending and verified empty. Fix terminal job handling and invalid numbers. | 0, parallel with 1A | Block counts, fail one bucket, simulate 120 polls, reject set list, restore connection. No false zero, completed toast or NaN. |
| 1C · M | Accessibility. F06–F08 shortcut guards, row indices, keyboard equivalents, meter semantics, dialog return and form names. | 0 for primitives. Integrate shared Library, TrackTable and EnergyMaps edits after 1A/B | One action per chord, one main landmark, correct absolute row positions after scroll and group collapse. Pass keyboard and assistive-technology checks. |
| 2 · M | Design system. Introduce roles above `index.css`, shared sizes, text, focus, color pairs, state labels and preference precedence. Add specimens to the existing Lab gallery and reuse `design-lab/StudioShell.tsx` and `compare.html` for the connected workflows. Keep `#dense`, `#audition` and `#balanced` as comparison controls. | 0 and agreed visual direction | Both themes and OS preferences pass on supported surfaces. Preserve `cn` merging, legacy utilities and native masks. |
| 3 · L | Library pilot. F04/F05/F09. Trial Fit and idle player, compact inspector, reserved actions and opaque rows in the Lab. Integrate behind a reversible local choice after validation. | 1A–C and 2 | Default split recovers without resize. BPM/key stay visible in Fit. No covered cells, scroll jumps, lost selection or changed saved widths. |
| 4 · L | Sets, Rating and performance frame. Reuse SetColumn and TaggingQueue across split/full. Check focus-mode restore and live height budgets. | 3 | At 1440 × 900 with idle player, rating, audition and Next are visible. Two loaded decks stay operable at 1440 × 900. Playback, REC and controller routing survive navigation. |
| 5 · M | Navigation, Sources, Settings, help, first run and secondary views. F10–F12 and the remaining audits in the route matrix. | 2 and validated work-area rules | No dead capability results, correct profile words and search scope, narrow list return, one primary onboarding decision, correct system launch. |
| 6 · M | Release and design owners. F13 refresh docs, tests, native appearance and design-sync assets. Review independently. | 3–5 | No unexplained visual differences, checks green on the final revision, dated source manifest and explicit gaps. |

**Rollback.** Keep visual changes separate from correctness fixes. Restore existing aliases and disable the pilot on regression. Disabling it must preserve the original columns, deck preferences, unsaved work and metadata. No schema migration, new package or rewrite of player ownership is required.

### Verification before switching defaults

- **Behavior.** Run `bun test` and `bun run build` in `frontend` plus `bun run lint:js` and `bun run build:desktop`. Track any timeout separately. Keep `typeScale`, `captions`, `pageInsets`, `icons`, `themeSwitch`, `tablePreferences`, `tableLook`, `librarySplit`, `taggingSplit`, `shortcuts`, `bandMeter`, `measuredFacts`, `setTimelineGolden`, `topBar`, `nativeMenu` and `playerLayout` contracts. Supplement source-string assertions with rendered checks.
- **Visual matrix.** Night and Solar, System on both OS appearances, both profiles, 1440 × 900, 1600 × 900 and 1920 × 1080, plus 800 × 600 only as a smoke check that the window opens and can be resized. Add portrait web, 200% zoom, all density pairs, left/right/bottom nav, empty and loaded decks, busy title bar, controller, offline, disabled, hover, focused, selected, batch, open and playing states. Include high contrast, reduced motion and reduced transparency separately and together.
- **Access.** Keyboard-only and pointer, VoiceOver on macOS and NVDA on Windows. Test a long virtual list, nested dialog, a failed job, a filtered list, context menu, hidden view, dirty draft and point audition. Use the [standards and exceptions](README.md#accessibility-reference-points) in the audit.
- **Safety.** Use disposable test data and generated audio only. Confirm no writes to source audio or DJ applications, no transfer or export outside configured fixture paths, no loss of controller input, interrupted playback, false job success or broken recording guards. Profile a large synthetic catalog at the same row count before and after. Compare mount counts, scroll and selection latency and idle work. Investigate regressions before enabling the preset.
- **Platform.** Run native QA against a fixture on both platforms. Include splash, startup failure, updates and window materials. Run backend checks when changing generators or response handling, and native checks when changing Rust. Reconcile `DESIGN.md`, `docs/DESIGN_PLAYBOOK.md`, `AGENTS.md`, help, theme twins and `frontend/.design-sync` together. A skipped probe is unknown.
