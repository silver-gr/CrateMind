---
name: set-health-check
description: Quality check of a DJ set recorded in CrateMind, plus the self-evident fixes. Finds the last recording, measures loudness, peaks, clipping, holes and stereo, compares every track with its own file, explains hand-overs that sank, then trims the silence at both ends without re-encoding and writes a tracklist. Use when the user asks to check, review or clean up a recorded set, wants a recording ready to upload, or says things like «έλεγχος ποιότητας στο set», «το τελευταίο set που έγραψα», «κάνε ό,τι κάνουμε σε κάθε set», "check my last set".
argument-hint: "[recording name or path]"
---

# Set health check

One script does the measuring. Your part is to read it as a sound engineer would and tell the DJ what matters.

## 1. Run it

From the repository root (needs `uv`, `ffmpeg` and `ffprobe`; about half a minute for a two-hour set):

```bash
uv run .claude/skills/set-health-check/scripts/check_set.py --trim
```

It takes the newest recording of ten minutes or more from CrateMind's export folder, or the one you name. Leave out
`--trim` when the user wants the check alone. `--data DIR` points at another data folder (the one with `active.json`).

- Do not start it while a set is playing or recording: it loads the processor.
- It reads the live collection and never writes to it. With `--trim` it creates `<recording>-cut.<ext>` and
  `<recording>-cut-tracklist.txt` beside the recording. The recording stays as it is, and existing files are never replaced.
- It compares every kept sample of the cut file with the recording and removes the cut file if one differs.
- If it stops with an error, say so. Do not cut the file another way.

## 2. Read the result

| Line | Normal | Worth telling |
|---|---|---|
| Integrated LUFS | within 1 LU of the Auto Gain target (−12 by default) | further off, or a single track 1.5 LU from the rest |
| True peak | under 0 dBTP | 0 or more |
| Clipped | 0 s | anything else, with its place |
| At the safety limiter | a few seconds | minutes: the mix is driven too hard |
| Correlation | median over 0.5 | minutes below zero: parts vanish on a mono system |
| Silence | «in the file too» is music | «NOT in the source file», or dead air inside the set |
| File vs mix | 0.0 | the same offset on every track of a deck: a knob or the crossfader sat off its place all night |
| File quality, in the notes | no note | how many of the files are flagged, not only which; `UNKNOWN` is a file not measured since it changed, with what it was before |
| Hand-overs that sank | none | each one: when, how long, automatic or by hand, and which control did it |

`UNKNOWN` means it was not measured. Report it as that, never as passed. The causes come from «Καταγραφή μίξης»; when it
was off, say what you can see and that the cause is not known, and suggest turning it on for the next set.

A dip can be the music itself. «The files alone, full up» says how far under the neighbours each file was at that
moment: near 0 dB means the music was there and the mixer held it back, and a large minus means that file was quiet.

## 3. What to fix, and what to leave

- **Fix without asking:** the silence at both ends, and the tracklist. `--trim` does both.
- **Offer, do not do:** cutting dead air of 10 s or more inside the set. It changes the set. After a yes, move the first
  cut file away and run again with `--trim --cut-dead-air`; only true digital silence is dropped.
- **Never:** change levels, re-encode, normalise, touch the music files, or edit a transition.
- A fault of the app (an automatic transition that sinks, for example) is a finding to report. Do not change code for it
  unless asked.

## 4. Report

In the user's language, and in plain words: explain a term such as LUFS the first time it matters.

1. The verdict first: is it fit to upload?
2. The few numbers that carry it, in a small table.
3. What was fixed, with the new length and the full paths of the new files.
4. What to listen to, with times. The script says which file its times are on; use the cut file's when there is one.
5. What to do differently next time, such as centring the crossfader.

Leave out what is normal. If a chart tool is at hand, the line with the LUFS of each minute makes a good one; its minutes
are the recording's, not the cut file's.
