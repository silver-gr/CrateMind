# Phase 1 DJ assistance implementation plan

> **For agentic workers** — Follow the repository guide. Use the approved parallel Codex workflow. Each checkbox produces a result another worker can verify. The lead owns integration, documentation, the scoped commit and release checks.

**Goal** — Give a DJ a concise, representative listen to a newly analysed track and a reachable cue for a next-track suggestion. Keep the final decisions with the DJ.

**Architecture** — Extend the existing desktop/web React client. Keep clip selection and entry arithmetic pure. Reuse section maps, measured grids, existing loudness data, range streaming, recommendation ordering and the deck clock. Do no expensive analysis on the live path.

**Tech stack** — TypeScript, React, existing audio and transport helpers, Bun tests, Vite. Baseline `e09ec5a1`.

**Spec** — The two contracts below implement the local-first versions of #11 and #1 in the 19 December feasibility study. No model downloads, extra dependencies, source edits, library migration, new service, permanent new cue or automatic transition.

## Global constraints

- UI in Greek. Preserve the existing Track controls, the 46 px Next Up strip, the history rules, source files, manual ratings, beatgrid overrides, saved cues and transitions. DJ-only enhancements. Preserve Therapy and existing switch-off behaviour.
- Start sound only from an explicit action. Refuse or stop a preview on conflicting playback or recording. A suggested entrance only loads a free, paused deck. Never enqueue Play, change Sync, touch the outgoing transport or silently move a stale target.
- Automated checks use synthetic material, no real music, private databases or credentials. A separate owner listening exercise uses anonymous trial numbers. Keep that material outside Git.
- Reuse existing trust checks, including the structure quality threshold of 0.8. Show partial coverage and uncertainty honestly. A short fill can occur inside a measured bass run. No claim of vocal absence or collision detection in this phase.

## Review focus

1. A break at either file edge must leave material on both sides of an offered return. A short or uniform song may legitimately yield fewer than three clips.
2. A seek or decode settling after a selection change must never restart the old preview. Preview gain must preserve the break-to-return contrast.
3. Half-time, double-time, irregular grids and manual downbeats must follow the actual deck's Sync and grid rules.
4. A delayed detail response, new load, owner, seek, loop, transport handover or missed deadline must never cause a late load or seek. No unrelated card should change identity under a pointer every beat.
5. Unknown maps, loading, missing media and analysis refreshes must leave ordinary playback and ordinary suggestions usable. No extra reads when the feature is inactive.

## Workstream A · Three excerpts per track

Once normal analysis has supplied a map, expose an on-demand audition from the selected track. No separate scan or clip files. One action plays the available sequence. The user can audition a single labelled moment, stop, or continue listening from that passage.

### A1 · Select the moments

Create `frontend/src/lib/trackExcerpts.ts` and `frontend/tests/trackExcerpts.test.ts`. Input is the resolved grid, measured structure and duration in source seconds. Output is an ordered list of at most three `{ kind: "groove" | "contrast" | "return", start: number, end: number }` records.

- [x] Pin the normal case in a failing test. At 160 BPM in 4/4, eight bars last 12 s. A return at 96 s spans 90–102 s on a straight grid. Check variable grids, invalid numbers, missing maps, short tracks, near duplicates, file edges and stable ties.
- [x] Run `bun test tests/trackExcerpts.test.ts` from `frontend`. Select a sustained main section away from builds and changes, a distinct sustained change, and four bars either side of a measured bass return. Use actual beat positions. Prefer a genuine return over a duplicate. Return only useful, bounded choices. No repeating a single excerpt to fill slots.
- [x] Rerun the suite with `tests/trackStructure.test.ts`. Require deterministic, non-overlapping in-file ranges. Verify the selector independently of playback.

### A2 · Audition without loading a deck

Use `frontend/src/lib/excerptPreview.ts` for the controller, `excerptPreviewOutput.ts` for the isolated transport and `frontend/tests/excerptPreview.test.ts` for cancellation, gain and seeks. Mount `TrackExcerpts.tsx` in the DJ Track inspector in `frontend/src/components/ProfileEditor.tsx` and the visible `pages/TaggingQueue.tsx`. Keep the two open states above track changes. The session shares one volume, including mute. Offer the optional seven-day import filter in `queuePaging.ts`. Use the existing track map reads and `audioUrl(track.id)`. The preview owns only its own media and lifecycle.

- [x] Write tests with fake media for pause, advance, stop, resume ordinary listening, decoder errors, rapid clicks, track change and unmount. Include the case where a deck starts, REC arms or the page becomes hidden during a pending seek.
- [x] Implement a cancellable single-owner session. Seek before unmuting, fade edges, use the stored whole-track gain and peak limits where available, and keep a conservative fallback. No fresh loudness job. Keep output separate from deck registrations, master recording, saved cues and history. Cancel pending callbacks, timers and media on release.
- [x] Add Greek labels, start times, obvious stop and continue choices, keyboard access and honest empty states. Avoid reflow of existing actions. Verify the original inspector layout and all new tests with `bun test`.

## Workstream B · Next track with an entry point

Keep the current ability to load normally. Offer the explicit timed action only for a trustworthy, reachable alignment. Describe the cue on B, the remaining bars on A and the measured run after the bass arrives. State the Sync assumption. Never infer absence of vocals.

### B1 · Plan the entrance

Use `frontend/src/lib/nextUpEntry.ts` and `entryTiming.ts` with matching tests. Check whether Sync can follow the entire lead, including an interior tempo jump. Consume `MixDeck` for source and candidate, the effective Sync fold and existing phrase/cue preferences. Produce an entry containing cue, target, press time, incoming bass time and measured run, or an explicit unavailable result. Reuse `mixPoint.ts`, `deckSync.ts` and `beatGrid.ts`.

- [x] Add a red regression for the 160 BPM fixture. A at 108 s reaches its outro at 144 s. B returns at 96 s after a 16-bar break. The 16-bar lead starts at 72 s, launch at A 120 s, eight bars away, and B runs 64 bars to the next break. Reject a missed alignment and quality 0.2.
- [x] Use `cueForDrop` and `bassReturnCues`. Preserve existing exclusion and manual override semantics. Measure from the proposed bass, combine contiguous bass sections, stop on a real break and distinguish the end of the track. Verify uneven grids and octave folds. Compare only valid entries. Keep the existing musical order as the control.
- [x] Run the new tests alongside `tests/bassReturnCues.test.ts`, `tests/mixPoint.test.tsx` and `tests/nextUp.test.tsx`. No new calls to the recommender per clock tick.

### B2 · Show and apply the entry

Modify `frontend/src/components/NextUpStrip.tsx` and `NextUpCard.tsx` with focused helpers for data, clock and loading. Reuse the current 24-candidate response, exclusions, three-card limit and measured summaries. Use `nextUpData.ts` to resolve full data for the three displayed candidates and `nextUpPlacement.ts` for cancellable placement. A click may replace an explicitly identified paused track. It must leave the playing deck and its Sync reference alone. Keep refreshes local to the strip.

- [x] Test stale answers, partial fetch failures, a target becoming occupied, reloading the same ID, late seeks, explicit user movement, a missed launch, controller playback and disabling the feature. Retain the plain load action, context menus and energy switch.
- [x] Resolve a paused virtual candidate from the real grid and source position. Keep the action distinct from the ordinary load. Recheck the plan and identities on click and after awaited work. Use `load(target, track, { play: false, ifIdle: true, placed: "seek" })` only for an accepted placement. Recheck ownership, play and movement before applying any deferred seek. Discard stale intent and refresh the outdated offer.
- [x] Test the card at narrow and wide sizes, both directions, with helper on and off. Verify no per-frame React navigation updates, no load on new ownership and no scheduling of Play.

## Workstream C · Verification and listening research

- [x] Lead runs targeted checks, then `bun test` and `bun run build` in `frontend`. Exercise actual UI with synthetic data where possible. Record what was measured separately from listening quality. Update Greek and English feature documentation and the owning rules.
- [x] In the separate research workspace, prepare a reproducible manifest and answer sheets from existing anonymous group/fold assignments. Count all 100 original entries.
- [ ] Verify identity, current map availability and unknowns before listening. Never replace changed or missing tracks, expose ratings, call providers or regenerate the selection. The old energy benchmark's 95 scored tracks do not define this population.
- [ ] Use the reserved pilot fold 1, excerpt folds 3 and 4 and timed suggestion folds 2 and 5. Freeze settings, gain, ordinary shortlist and methods before scoring. Report artist grouping and the Hi-Tech skew. In the excerpt arms match the time budget, counterbalance order, record explicit keep/skip/defer and time, and recheck all skips blind. For ten outgoing contexts compare regular and timed entries using the same ordered eligible candidates, include no-pick outcomes, audit alignment and re-listen next day.
- [ ] Treat the trial as directional. Target a 20% lower median decision time without more than five percentage points additional false skips, fewer auditions with at least eight of ten timed choices retained, and zero unsafe actions. Report raw counts and inconclusive cells. No automated assertion of musical quality. No release claim from a synthetic pass.
- [x] Lead verifies the scoped changes and local checks. The installed Mac preview was running, so its bundle was left alone. No push or release.

## What was verified

The full frontend run passed 7,730 tests across 466 files. The web and desktop frontend builds, source lint, the import-date search and search documentation checks passed. Browser checks used an isolated catalog with 100 synthetic rows and generated audio. Chromium played all three excerpts, kept them out of deck history, respected mute across track changes and placed timed cues in both directions. A changed saved cue invalidated the old offer before it could replace the paused deck. The macOS WKWebView check verified the excerpt controls with focus withheld and placed Deck A at 1:12 while muted Deck B kept playing. Active WebKit excerpt playback, Windows, physical controller behaviour and the private listening study remain unverified.

## Parallel schedule

In the first 6–8 hour development window, run A1, A2 and B1/B2 as independent ownership lanes while the lead prepares C. Integrate the two features as soon as their focused tests pass, then rerun the combined suite, review transport races and address regressions. Time estimates are planning targets. The next-day listening step remains a separate human evaluation.
