# CrateMind design audit

13 December 2026 · rc.5 · product, accessibility and implementation review

[Open the visual review and try the proposed Library](index.html) · [See the proposal as a still](preview.png) · [Read the system specification and delivery plan](SYSTEM.md) · [Inspect the proposed color roles](proposal.css)

## Decision

**Protect the work first.** A user can lose an unsaved Therapy note by selecting another track. A failed count request can make a populated library appear empty. Both problems were reproduced. Fix them before changing the visual defaults.

Then make track comparison the visual priority. At the desktop’s default size the empty inspector takes 330 px and the empty player takes 170 px. The set split misses its width requirement by 10 px. The loudest elements can be decoration, routine badges and floating actions. A flatter, opaque table, smaller idle player and a reversible layout that keeps tempo and key in view will do more than replacing the fonts or icon set.

The proposal is a candidate for the existing Design Lab. No new layout has been selected for production. The application, live library, user preferences, DJ applications and music files were left alone. All interaction checks used local test origins.

## Scope and evidence

- The baseline is `1a6f7ac8`. Line numbers below are relative to `frontend/src/` at that revision unless a different path is given. The working tree was active. Browser captures used a fresh production web build of the local checkout near the start of the audit. It included in-progress work. Subsequent commits `5992bf87` and `fd1223d2` changed Release History, shared dialog styling and native QA. That delta was read separately. The later Release History look has no visual sign-off here. The concurrent Design Lab update `1e3d5823` adds 47 connected mock destinations. Its screen map and the separate djay study are experiments. They do not expand production route counts.
- Parallel reviews covered foundations, components and interaction, product surfaces, independent visual critique and W3C reference material. The merged findings below distinguish browser reproduction, source inspection, isolated tests, calculations and design judgement.
- The web sweep reached all **30 route declarations** across both profiles. Some addresses open the same page or launch a window. A route check means navigation plus rendered DOM. The 25 numbered captures below are the visual sample. They cover wide, compact and minimum sizes, both themes, both profiles, successful and unsuccessful reads, and two loaded, paused decks.
- No native window, microphone, MIDI controller, live mixing, real provider, remote account, update installation or production library was used. No end-to-end screen-reader, forced-colors, real OS transparency, 200% zoom or platform-specific gesture certification is implied. A blank waveform on generated silence or unavailable media tells us about layout only.

## Highest-impact findings

**P0** protects unsaved work or data interpretation. **P1** affects core use, keyboard access or repeated mistakes. **P2** addresses consistency, maintainability and polish. The letters identify the evidence type. **B** means observed in the browser, **S** is source inspection, **H** is an isolated handler test, **M** is a modeled value and **J** is design judgement.

### F01 · P0 · Preserve unsaved Therapy edits · B + S

[Select a track](evidence/23-therapy.png) → [type a note](evidence/24-draft.png) → [return after another track](evidence/25-return.png). On Ocean Vortex the draft was «Δοκιμή · ήρεμη εισαγωγή». Clicking Pulse Pulse and then Ocean Vortex left the original field empty with no warning. Existing saved data was not erased.

`components/ProfileEditor.tsx:127–175,190–221,476–532` stores a local draft and resets it on track change. Status and tags can write immediately while notes and sliders use explicit Save. `pages/Library.tsx:561–566,1471–1491` changes detail and `lib/pageRail.tsx` documents a remount on switching to the inline layout.

**Fix.** Keep touched fields and their baseline per profile and track above the remount boundary. Show «Μη αποθηκευμένες αλλαγές» with Save and Discard, preserve drafts during fast browsing, and protect a dirty exit. Retain the changed-fields-only write so a concurrent deck edit survives. Test track A → B → A by click, keys and controller, portal changes, failed writes and profile switch. No silent auto-save.

### F02 · P0 · Distinguish an unavailable answer from zero · B + S

[Energy, 360 tracks](evidence/15-energy.png) → [the same library with count requests blocked](evidence/17-counts.png). The UI says «Κενή συλλογή» and suggests adding music. `pages/EnergyMaps.tsx:116–157,198–209` maps each rejected request to zero. A single failure can also distort an individual bucket. The full failure is reproduced. Partial failure is a code-path risk.

The same class of failure has several owners.

| Surface | Evidence and correction |
|---|---|
| Duplicates | `pages/Duplicates.tsx:201–232` uses an empty fallback on a failed list read and can show success for a still-running job after 120 polls spaced 500 ms apart. Require explicit `done`. After the polling budget say checking continues and link the existing job. Keep duplicate review non-destructive. |
| Sets | `pages/SetBuilder.tsx:212–229` does not catch initial list rejection. Match the loading, failed, retry and empty handling already in `components/library/SetSplitColumn.tsx:236–267`. |
| Library | `pages/Library.tsx:323–346,1330–1333` and `components/TrackTable.tsx:485–498` render failure and empty guidance independently. Give the empty path a successful-read prerequisite. |
| Sources | [Incomplete schema](evidence/12-sources.png) shows an unavailable notice, zero and «Διάλεξε λίστα» together. [Complete fixture](evidence/20-populated.png) renders both panes. `pages/Collections.tsx:185–218,415–420` should replace the dependent detail prompt during failure. This does not imply the complete catalog fails. |

**Fix.** Share the state rules in [the specification](SYSTEM.md#feedback-and-editing). Keep previously verified results labeled as stale, show unknown where inputs failed, and expose one local retry. Use `pages/SoundFamilies.tsx:160–175` as a starting point. Verify successful zero, timeout, rejection, partial response, route departure and retry.

### F03 · P1 · Reject invalid measurements before formatting · B + S

The [inspector](evidence/03-selection.png) and [rating panel](evidence/11-tag.png) display «≈ NaN bars» beside a positive mix-readiness signal. `scripts/synthetic_library.py:170–173` generates sections with `start`, `end` and `bass`. `lib/trackStructure.ts:10–19` expects `start_s`, `beats` and `level`. `lib/measuredFacts.ts:39–49,66–74,111–116` divides missing beats and formats the result.

**Fix.** Correct the generator separately from the reader. Require finite positive beats and finite nonnegative start times. Reject malformed sections before computing both readiness and break length. Use the existing «άγνωστο» reason for invalid input and distinguish it from a measured absence of breaks. Exercise incomplete, old, absent, valid and failed analysis fixtures. The screenshot proves behavior with malformed input only.

### F04 · P1 · Make the split usable at launch size · B + S

[Default](evidence/02-library.png) → [request split](evidence/05-split.png) → [wider window](evidence/06-wide.png). Native starts at 1440 × 900 with a minimum of 800 × 600 (`native/src-tauri/src/lib.rs:436–463`). With default navigation and inspector the measured main column is 1440 − 80 − 330 = **1030 px**. `lib/librarySplit.ts:26–45` requires 560 + 480 = **1040 px**. `pages/Library.tsx:285–323,1333,1372,1425` separates intent from rendering, yet the pressed button follows intent. The no-room message is accurate and offers no direct action.

| Browser state | Table viewport and content | What fits before horizontal scrolling |
|---|---|---|
| 1440 × 900, inspector open | 986 / 1755 px | Identity through Energy. BPM and key are offscreen. |
| 1366 × 768, inspector open | 912 / 1755 px | Even less room for comparison. |
| 1024 × 768, inspector open | 570 / 1755 px | Identity, waveform and a fragment of the next field. |
| 800 × 600, inspector stacked | 666 / 1755 px | Five complete rows above the stacked inspector and idle dock. |
| 1600 × 900, split and inspector | 516 visible in the capture | The title column alone consumes 381 px. |

The full fixture includes provider columns. The owner-tuned order and widths live in `lib/tablePreferences.ts:8–56,73–100,167–188`. Horizontal scrolling is intentional. Make comparison possible without changing the canonical order or shared widths. Offer a reversible **Fit** preset, temporarily fold the inspector when doing so makes a requested split fit, and restore it on exit. Below the threshold provide a direct full-page alternative. Treat a resize as temporary. The empty hint at `lib/librarySplit.ts:48` still suggests a removed row + button. Align it with the real menu and drag paths in `components/TrackTable.tsx:326–328` and `components/SetTimeline.tsx:258–259`.

### F05 · P1 · Keep actions clear of content and put rating in reach · B + S + J

- [Rating at 1366 × 768](evidence/18-rate.png) shows the quick-rating heading and none of its choices. The preview reserves about 270 px with no waveform and the idle player takes 170 px. [At 1440 × 900](evidence/11-tag.png) the status buttons just fit. Keep audition, Next and the primary rating choices visible together. Compact the no-waveform state and propose a 48 px empty drop target that expands on demand.
- [Night set](evidence/19-builder.png) and [Solar set](evidence/10-sets.png) show the floating play button over a key. The permanent controls in `pages/SetBuilder.tsx:529–536` and hover actions in `components/SetTimeline.tsx:455–457` need separate space. Keep tempo, key and warnings readable when actions appear. A portrait default also calls the persisted navigation toggle in `pages/SetBuilder.tsx:436–458`. Restore the prior choice when temporary focus ends.
- [Two paused decks](evidence/21-decks.png) leave a measured 256 px main height. [At 800 × 600](evidence/22-compact-decks.png) waveform collapse already helps, but floating A/B actions sit over row content. `components/layout/AppShell.tsx:107–123,247–284`, `lib/deckView.ts:16–43` and `lib/playerLayout.ts:12–19` should share a minimum working-height budget. Keep loaded decks and transport positions stable. The proposed idle height applies only when unloaded.

### F06 · P1 · Give each shortcut one owner · S + H + B

`pages/Library.tsx:850–878` accepts a lowercase K without testing modifiers. `components/CommandPalette.tsx:340–355` also accepts Ctrl/Cmd+K. An isolated two-row test of the extracted listeners reproduced both a previous-row action and palette opening in either listener order. In the [full Chromium session](evidence/04-command.png) both chords opened the palette and the selected Ocean Vortex row stayed put. Treat this as a handler-level risk until a full application test reproduces it. Use the modifier, composition and cancellation checks already in `pages/TaggingQueue.tsx:491–504`. Verify both keyboard layouts and scroll position.

Keep the active-deck Space policy and contextual hints (`lib/keyboardGuard.ts:74–107`, `components/MiniPlayer.tsx:809–848`, `tests/shortcuts.test.tsx:72–81` under `frontend/`). Add an equivalent selection action when Space belongs to transport. Make the visually hidden seek control’s focus visible on its waveform. Do not blanket-disable keyboard control after a deck click.

### F07 · P1 · Make small data and interactive semantics reliable · B + S + M

| Component | Evidence | Required change |
|---|---|---|
| Track metadata | [Night](evidence/03-selection.png) and [Solar](evidence/09-solar.png). At `components/TrackTable.tsx:637–638` the remix suffix inherits faint ink and adds 60% opacity. Computed size was 11 px. The model over a flat panel gives 3.08 / 2.49 to 1, versus 6.07 / 5.62 for full faint ink. | Remove compound dimming. Keep the remix, artist and missing-file reason legible on every row state. Review the entire-row `opacity-40` at lines 596–597. |
| Set numbering and color bridge | `components/SetTimeline.tsx:359` layers 80% cyan on 10% cyan. The Solar panel model gives 3.71 to 1. In `index.css:269–272,400–403` default accent and destructive foreground pairs model around 2.1 to 2.7 on their solid fills. | Pair each solid with dedicated foreground. Test actual backgrounds. `components/ui/button.tsx:10–24` has overrides, so the bridge numbers alone cannot rate an individual button. |
| Virtual table | At 1366 × 768 the DOM contained 24 mounted track rows, a table count of 360 and no row indices. `components/TrackTable.tsx:341–342,441,500–506,546–565` plus `lib/selection.ts:1–44`. | Count the header and exposed group rows consistently. Give each mounted row its absolute index and add a keyboard route to range/toggle and point audition (`components/WaveStripCell.tsx:110–132,185–205`). Avoid a tab stop on every cell. |
| Rating and maps | [Energy](evidence/15-energy.png) contained 25 buttons inside a grid with no semantic rows. `pages/EnergyMaps.tsx:337–396`. `components/ui/BandMeter.tsx:168–169` can emit 0 below min 1 for an unrated value. `components/ui/Segmented.tsx:56–80` nests editable buttons in a meter. | Use an accessible button group or a complete keyboard grid. Separate read-only meter, explicitly unrated text and editable named group. Retain the already grouped editable BandMeter. |
| Structure | [Rating](evidence/18-rate.png) contained two main landmarks in each profile. `pages/TaggingQueue.tsx:795–841` and `components/layout/AppShell.tsx:263`. | Let the shell own main. Label the inner rating section and keep the split out of the tab order while hidden. |

The old color estimates use `lib/wavePalette.ts:72–99` for conversion and gamut fitting, sRGB alpha compositing, then relative luminance. They are flat-surface estimates. Real overlays, artwork, native materials and hover stacks require rendered checks.

### F08 · P1 · Normalize focus, fields and dismissal · S + B

The [Settings focus ring](evidence/13-settings.png) and [palette keyboard cues](evidence/04-command.png) are good starting points. Of 33 shared `DialogContent` uses outside the UI folder, seven pass `onCloseAutoFocus`. No shared trigger sites were found. That inventory flags a review boundary. Individual dialogs may restore focus elsewhere. Use the connected-opener pattern in `components/SettingsDialog.tsx:103–117` and `components/ReleaseHistoryDialog.tsx:12–37`. Cover controlled launch, nested dialogs, trigger removal and the case where a search clears on first Escape. On the fixture the first Escape cleared Settings search and the second closed it.

In `components/library/LibraryCrates.tsx:290–312,371–386` replace the placeholder-only editor and English «Query…» with associated Greek labels and give the clickable container a real primary action beside its children. Associate notes in `pages/TaggingQueue.tsx:1070–1079` and the destination in `components/FlowFinderPanel.tsx:215–219`. Pair help with the field in `components/settings/SettingRow.tsx:85–91,122–137`. In `components/SetClockPanel.tsx:43–50` and similar uses, keep the clear button outside the label when `components/ui/clearable-field.tsx:50–73` inserts it.

### F09 · P1 · Separate identity, status, selection and decoration · B + J

[The 1024 px table](evidence/07-compact.png) and [its Solar counterpart at 1440](evidence/09-solar.png) show the illuminated mark through data and behind controls. It is an intentional brand feature. `components/layout/PageMark.tsx:5–34,43–66` defines a seven-second pass every twenty seconds. Keep the brand on the shell, idle spaces and expressive surfaces. Test opaque work lanes in a reversible preset. Give the open track a cyan edge, batch membership a separate fill and visible count, and deck assignment its A/B label. Keep the established status and key meanings.

In [Therapy](evidence/23-therapy.png) the «ΕΓΚΕΚΡΙΜΈΝΟ» badge is clipped. `components/ui/StatusBadge.tsx:9–16,34–69` capitalizes the legacy weapon value across profiles and duplicates part of `lib/roleLook.ts:15–22`. Use one profile-aware status source with explicit short and full labels. Verify the supported legacy keys against `lib/labels.ts`. Keep the intentional DJ BANGER treatment and the role’s lighter hierarchy.

### F10 · P2 · Give destinations and commands consistent names · B + S

[Πίνακας](evidence/16-dashboard.png) opens Κατάσταση over Αρχεία, then the URL returns to Library. The launcher looks like a page link. `components/layout/Sidebar.tsx:42–76`, `app/App.tsx:60–89` and `pages/Library.tsx:596–622` should present a drawer action with open state and return focus. `components/CommandPalette.tsx:116–141,396–402` names both a Sets panel and the full builder, omits the five Sources destinations from its navigation array, and uses panel URLs that can drop search context. Extend the existing destination data and `lib/libraryViews.ts:69–79`, keeping scope through navigation where valid. Preserve platform menu, capability and profile filtering. Keep legacy deep links.

### F11 · P2 · Make Settings results and secondary panes specific · B + S

[Controller search](evidence/14-search.png) on web points to Decks, where help mentions the controller but the dedicated section is absent. `lib/settingsSections.ts:75–100,131–141` has eight sections and 25 anchors. Gate anchors and explain matches using the same capabilities as `pages/Settings.tsx:678` and `components/UpdateSettings.tsx:24–26`. Keep one-line consequences in view and fold long explanations such as `pages/Settings.tsx:655–656`. Never hide a safety warning behind disclosure.

Below the wide breakpoint, `pages/Collections.tsx:376–415`, `CanonicalMetadata.tsx:344–375`, `UnifiedLibrary.tsx:510–555` and `CollectionProvenance.tsx:269–305` stack details after lists. Give a narrow selection an immediate detail view with a return to the same scroll position. Maintain explicit distinctions between local, remote-only, missing and unresolved recordings.

### F12 · P2 · Sequence onboarding and respect appearance preferences · B + S

[At first visit](evidence/01-start.png) profile choice, install, analysis, recording controls and an empty transport compete. `components/InstallPrompt.tsx:9–43` uses a four-second delay without a profile or onboarding check. Delay installation until after setup. Preserve the two equal profile choices, scan safety message and a clear way to change the decision.

- Web `frontend/index.html:14–27` and native `native/src-tauri/src/storage.rs:33–48` fall back to dark for a stored system setting. `lib/theme.ts:28–54` resolves actual appearance after preference load. Test light OS cold start through native splash, browser chrome and app. The mismatch is source-based. No flash duration was measured.
- `index.css:423–445,657–669,711–750` and `lib/seeThrough.ts:31–46` allow later Mac material rules and tooltip transparency to defeat a solid preference. Give accessibility settings the final override and test the native material itself.
- `index.css:1123–1141,1193–1203` and `components/layout/AppShell.tsx:215–223` already cover many effects. Check 31 of 47 spin lines and six of 19 pulse lines without a same-line motion variant, including `pages/EnergyMaps.tsx:238,257,279,299`. This search cannot account for ancestor rules. Test both OS and in-app switches. Keep functional playhead, meter and recording feedback.

### F13 · P2 · Reconcile the published rules and production UI · S

The current [design guide](../../../DESIGN.md) and [playbook](../../DESIGN_PLAYBOOK.md) give the project a strong base. They describe neutral selection, one 12% tint recipe and weights through 600. Production uses cyan row fills, variable tints and bold filled status labels. Compare `components/TrackTable.tsx:583–597`, `lib/tones.ts:4–13` and `components/ui/StatusBadge.tsx:55–69`. The dashboard description predates its move into the Library. Document deliberate changes rather than deleting them to match old prose.

The 67 tracked design-sync previews and compiled CSS predate current navigation, scrollbars, tour, wordmark and Library cutouts. `git rev-list --count d8d439af..1a6f7ac8 -- frontend/src` returned 398 source-touching commits after the last tracked compiled CSS change. This measures elapsed change. It does not count broken components. Refresh the catalog after role and component decisions. Record revision, modes, component coverage and exclusions. The new [Design Lab](../../../frontend/design-lab/README.md) already supports shared fixture selection, a silent transport, in-memory sets and paired 1440/1024 captures. Pilot the new roles there using the real shared table. Its mocked navigation and provider availability cannot prove production routing, permissions or playback behavior. No dependency change is needed.

## Implementation inventory

The baseline has 335 TSX files, 23 CSS files with 2,185 lines, and 1,272 lines in `index.css`. The themes, caption scale and Greek-capable fonts are worth retaining. New work should extend the existing TypeScript, Radix, Tailwind and native shell contracts.

| Survey | Observed | Interpretation |
|---|---|---|
| Shared UI | 70 TSX modules in `components/ui`. The import review found 65 with incoming references among 667 source TS/TSX modules. | Check `EnergyMeter`, `ScrollFade`, `alert`, `card` and `scroll-area` against previews and tests before archival. Import counts cannot establish dead code. |
| Action sites | 373 Button in 101 files, 219 literal outline, 207 small, 66 extra small. 206 native button sites in 92 files, 9 SpecularButton and 7 HoldButton. | Prioritize buttons, focus and size contracts. Hardware pads, waveform actions and contextual handles deserve explicit exceptions. |
| Forms and choices | 48 Input, 9 SearchField, 22 native inputs, 33 Select, 23 Switch, 10 Slider, 27 ChoiceSwitch and 59 SmartChip. | Review 22 Button, 19 Input and 8 SelectTrigger sites with literal height/size overrides before adding sizes. Preserve specialized ScrubField heights. |
| Overlays and feedback | 35 Dialog roots, 33 shared contents, 2 custom contents, 2 sheets, 27 ActionContextMenu, 16 Popover, 4 DropdownMenu, 133 Tip, 55 EmptyState, 37 LoadingLine. | Use the existing overlay stack, translated API errors and delayed progress. The route fallback in `app/App.tsx:58` currently uses its own text. |
| Color and type | 618 cyan utility references across 166 files. 153 white/black references across 46. 320 mono references in 114. 27 bespoke type-size matches in nine hardware files. | Audit by semantic job. Preserve role-specific data color, technical numerics, masks, imagery, meters and calibrated hardware. |
| Motion and focus | 121 numeric duration matches and 11 token-based. 79 ring-2 and 71 outline-2 focus-visible utility matches, plus 10 three-pixel ring matches. 29 test files literally reference `index.css`. | Define inside and outside focus, motion roles and behavioral tests before changing selectors. Do not remove invariant coverage to ease migration. |

**Method.** Read pinned source via `git archive 1a6f7ac8 frontend/src`. The component review counted JSX opening and self-closing tags outside `components/ui` with the TypeScript parser, excluding definitions in those 70 modules. One occurrence can render many controls. The foundation review counted textual utilities, including variants and strings. Neither survey classifies a match as a failure. The code review ran alongside unrelated edits. Use the figures as a baseline for prioritization.

## Route coverage

`app/App.tsx:49–98`, `lib/libraryViews.ts:25–59` and `lib/capabilities.tsx:46–60` own the route and profile contracts.

| Family | Coverage | Next verification |
|---|---|---|
| 5 work pages | `/library`, `/tag`, `/sets` visually reviewed. `/artists` and `/history` reached in the DOM. | Research review, populated history, empty and failed loads, persistent playback. |
| 5 capability-gated pages | `/collections` reviewed with working and incomplete identity fixtures. `/provenance`, `/recovery`, `/canonical` and `/unified` reached with the complete fixture. | Large lists, keyboard return, offline availability, safe review and export. |
| 10 view aliases | `/energy-maps`, `/key-harmony`, `/collection-gaps`, `/tag-cloud`, `/phrase-finder`, `/sound-families`, `/dj-stats`, `/names`, `/duplicates`, `/replace-list`. All nine DJ and six Therapy views reached. Energy reviewed visually and with failed requests. | Validate scoped counts versus whole-library views. Exercise stale and no-match states, long labels and return from hidden cached views. |
| 6 redirects | `/`, `/dashboard`, `/crates`, `/playlists`, `/smart-folders`, `/flow` reached Library. Status drawer reviewed. | Check query and panel preservation through browser history, palette and native launch. |
| 4 launchers | `/settings`, `/glossary`, `/changelog`, `/prep` opened dialogs. Settings reviewed visually. | Keyboard return and long reader content, dirty exits, zoom, native launch. |
| Outside the router | First profile, command palette, dock, mixer, track inspector, ratings, set and status surfaces sampled. Onboarding scan, About, tour, recording review, export dialogs, transition editor, controller, MilkDrop and its separate window require deeper state checks. | Keep these in the release matrix even when the route smoke test passes. Native splash, error/retry, installer, updates, menus, drag regions and window materials require platform QA. |

## Numbered visual record

[Inspect all 25 captures with notes](index.html#evidence). Each link opens an original capture. The order groups tasks and stress cases. Screens 20–22 use a second synthetic catalog.

| Step | Check | Health and observation | Finding |
|---|---|---|---|
| [01](evidence/01-start.png) | Choose a profile | **Competing prompts.** A clear, reversible choice between DJ and Μουσικοθεραπεία competes with a bright installation prompt. Defer the web prompt until the first task ends. | F12 |
| [02](evidence/02-library.png) | Open Αρχεία | **Constrained.** The table has 986 visible pixels for 1,755 pixels of content. An empty 330 px inspector and a 170 px idle dock hold space before a track is chosen. | F04 |
| [03](evidence/03-selection.png) | Select Ocean Vortex | **Misleading value.** The selection edge is clear. BPM and key appear below large artwork. The fixture lacks beat counts and the inspector prints “≈ NaN bars”. | F03 |
| [04](evidence/04-command.png) | Open Εντολές | **Useful, with a shortcut risk.** The active row and keyboard hints are distinct. Selection held in the browser. Isolated handlers both respond to modified K. Add a regression test. | F06 |
| [05](evidence/05-split.png) | Request the split at 1440 | **Blocked.** The toggle lights up. The message asks the DJ to hide a panel or enlarge the window. The available column is 1,030 px, ten short of the limit. | F04 |
| [06](evidence/06-wide.png) | Widen to 1600 | **Constrained.** The set opens. Just 516 px remain for track comparison. A title and part of the waveform take up the visible width. | F04 |
| [07](evidence/07-compact.png) | Resize to 1024 | **Constrained.** A 570 px table and large artwork compete for space. The lit page mark sits behind several rows and floating actions. | F09 |
| [08](evidence/08-minimum.png) | Resize to 800 | **Constrained.** The inspector moves below the rows. Five full rows remain visible above the idle player. The inspector tab is visible before its content. | F05 |
| [09](evidence/09-solar.png) | Switch to Solar | **Low emphasis.** The selection survives the switch. Gray remix text at 11 px uses 60% opacity. The strongest color near the lower rows can come from the background. | F07 |
| [10](evidence/10-sets.png) | Read the set in Solar | **Crowded.** The sequence and duration are easy to find. Repeated transition chips compete with the exceptions, and the floating play button sits over a key. | F05 |
| [11](evidence/11-tag.png) | Rate a track in Solar | **Mixed.** Hotkeys and status are adjacent, but a large preview remains even with no waveform. The same malformed break value appears in the facts panel. | F03 |
| [12](evidence/12-sources.png) | Open an incomplete source catalog | **Conflicting guidance.** The reduced test schema produces an unavailable message. A zero count and a prompt to select a list remain visible at the same time. | F02 |
| [13](evidence/13-settings.png) | Open Ρυθμίσεις | **Strong baseline.** The eight sections are grouped and the focused search is easy to see. Use this opener and focus behavior as a reference for other windows. | F08 |
| [14](evidence/14-search.png) | Search for Controller on web | **Unclear result.** Search moves to Decks, where help mentions a controller. The desktop Controller section is absent. Show which text matched and where the setting exists. | F11 |
| [15](evidence/15-energy.png) | Read the Energy map | **Semantics gap.** The summary reports 360 tracks. Coverage appears as both numbers and gauges. The grid farther down contains 25 buttons and no semantic rows. | F07 |
| [16](evidence/16-dashboard.png) | Navigate to Πίνακας | **Unclear destination.** A status drawer opens over Αρχεία while the Files destination stays active. Indicate the open drawer on its launcher and restore focus on close. | F10 |
| [17](evidence/17-counts.png) | Block track counts | **False empty state.** The same 360 tracks now appear as «Κενή συλλογή». Keep count failures distinct from verified zero results and offer retry. | F02 |
| [18](evidence/18-rate.png) | Rate at 1366 × 768 | **Controls below fold.** The header, queue filters, preview and empty dock leave every quick rating choice below the visible area. Keep the primary rating actions with audition and Next. | F05 |
| [19](evidence/19-builder.png) | Inspect the set in Night | **Occluded key.** The floating play control overlaps the sixth key. Reserve controls outside the scrolling data lane and keep risk text stronger than ordinary transitions. | F05 |
| [20](evidence/20-populated.png) | Inspect a complete source fixture | **Useful baseline.** The selected list, source, membership counts and detail are visible together. At narrower widths, open the detail directly and return to the same list position. | F11 |
| [21](evidence/21-decks.png) | Load both decks, paused | **Tight workspace.** A/B rails and mirrored transport survive. The Library has 256 px of height. Generated silence explains the flat waveforms. No audio performance claim is made. | F05 |
| [22](evidence/22-compact-decks.png) | Resize two decks to 800 | **Action overlap.** Large waveforms fold away. A/B match buttons and another floating control overlap the table edge. Keep timing and transport stable, move actions into a dedicated strip. | F05 |
| [23](evidence/23-therapy.png) | Switch to Μουσικοθεραπεία | **Clipped label.** The axes and profile actions change. A status is clipped to «ΕΓΚΕΚΡΙΜ…». Verify long Greek terms and distinguish the profile’s deliberate vocabulary. | F09 |
| [24](evidence/24-draft.png) | Type a personal note | **Unsaved.** The note «Δοκιμή · ήρεμη εισαγωγή» is visible in Ocean Vortex. The save button has no separate pending indicator. | F01 |
| [25](evidence/25-return.png) | Switch tracks and return | **Draft lost.** After visiting Pulse Pulse and returning to Ocean Vortex, the note is empty. No confirmation appeared. This was an unsaved edit in a disposable fixture. | F01 |

## How this was checked

1. Built the current web entry to a fresh temporary directory. Served the compiled UI and FastAPI together on loopback. Used `scripts/synthetic_library.py` with 360 tracks, its reduced identity fixture and a 12-track synthetic set. Cleared inherited CrateMind variables and used `env_for`, with environment-file loading disabled. The generated track paths do not point to real audio.
2. Used a separate 60-track fixture for the populated Sources case and loaded decks. Added the `exact_fixture` identity database from `backend/tests/test_collection_consolidation.py:297–306`, 32-second generated silent files for the first eight tracks, and no structure records. Loaded A and B paused. The abrupt difference in waveform content between fixtures is expected.
3. Used Chromium through Ego Browser. Inspected saved captures, DOM geometry, focus, row counts, motion-independent states and profile text. Temporarily blocked only the synthetic origin’s `/api/tracks/count` requests, then removed the block. The browser draft test made no save request.
4. `frontend` checks ran on the active checkout. `tsc --noEmit` and the Vite web build passed. Vite reported a chunk above 500 kB and a future config-loader warning. The first `bun test` run had 6,361 passes and three audio test timeouts at five seconds. `bun test --timeout 30000` passed all 6,364 across 413 files, with 46 snapshots. After the concurrent Lab commit, the same 30-second test run at `1e3d5823` passed all 6,367 tests across 413 files. Both app and Lab type checks and a fresh web build passed on that revision. No default was changed. No native build or backend suite was run for these documentation artifacts.

## Accessibility reference points

Use the W3C guidance for [text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [essential non-text cues](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) and [pointer targets](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). For ordinary small UI text use at least 4.5 to 1. Essential control and state cues need 3 to 1 against their adjacent colors. Evaluate actual clickable bounds, spacing and the applicable exceptions before classifying a small glyph. Use the [virtual table](https://www.w3.org/WAI/ARIA/apg/practices/grid-and-table-properties/) and [dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) patterns as implementation guidance. Conformance requires testing the full interactive experience.
