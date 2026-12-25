---
name: set-health-check
description: Quality check of a DJ set recorded in CrateMind, plus the self-evident fixes. Finds the last recording, measures loudness, peaks, clipping, holes and stereo, compares every track with its own file, tells a designed pause at a hand-over from a quiet breath and from a dip nobody can explain, then trims the silence at both ends without re-encoding and writes a tracklist. Use when the user asks to check, review or clean up a recorded set, wants a recording ready to upload, or says things like «έλεγχος ποιότητας στο set», «το τελευταίο set που έγραψα», «κάνε ό,τι κάνουμε σε κάθε set», "check my last set".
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
| Silence | «in the file too» is music, «Σχεδιασμένη παύση» is the type he picked | «NOT in the source file», or dead air inside the set |
| File vs mix | 0.0 | the same offset on every track of a deck: a knob or the crossfader sat off its place all night |
| File quality, in the notes | no note | how many of the files are flagged, not only which; `UNKNOWN` is a file not measured since it changed, with what it was before |
| Βυθίσματα στις αλλαγές | none, or only the first two classes | «Ανεξήγητο»: when, how long, and which control did it |

`UNKNOWN` means it was not measured. Report it as that, never as passed. The causes come from «Καταγραφή μίξης»; when it
was off, say what you can see and that the cause is not known, and suggest turning it on for the next set.

### The three classes of a dip

The script reads which transition the set had saved for each automatic hand-over at the moment it played, and what that
type does on purpose (`scripts/designed_pauses.json`). Keep its class and its words:

- **«Σχεδιασμένη παύση»**: the type does this by design, such as the silent beat of «Κοφτό στο «1»» or the breath without
  bass of «Ταξίδι». Not a fault. Name the type in one line, or leave it out when there are many.
- **«Θέμα γούστου»**: a long quiet breath, with a track left open and the sound never stopping. Say how long and how deep,
  and stop there: no question, no advice, no fix. The owner likes such breaths.
- **«Ανεξήγητο, αξίζει να το ακούσεις»**: no type explains it, or it is longer or deeper than its type does (the line says
  by how much). Give the time and what the decks were doing. It is a place to listen to, not a verdict.

«Άγνωστος τύπος» comes with its reason: mixed by hand, nothing saved, an «Αυτόματο» that chose on the spot, a row that
does not fit what played. Never fill in a type from how it sounds or from the set as it is now.

An unexplained dip can still be the music itself. «Τα αρχεία μόνα τους, σε όλη την ένταση» says how far under the
neighbours each file was at that moment: near 0 dB means the music was there and the mixer held it back, and a large
minus means that file was quiet.

## 3. What to fix, and what to leave

- **Fix without asking:** the silence at both ends, and the tracklist. `--trim` does both.
- **Offer, do not do:** cutting dead air of 10 s or more inside the set. It changes the set. After a yes, move the first
  cut file away and run again with `--trim --cut-dead-air`; only true digital silence is dropped.
- **Never:** change levels, re-encode, normalise, touch the music files, or edit a transition.
- A fault of the app is a finding to report, and only an «Ανεξήγητο» dip can be one: say «βύθισμα που δεν εξηγείται από
  τον τύπο της», not «λάθος», until its cause is known. Do not change code for it unless asked.

## 4. Report

In the user's language, and in plain words: explain a term such as LUFS the first time it matters. These are practice and
learning sets, so keep it light.

1. The verdict first: is it fit to upload?
2. The few numbers that carry it, in a small table.
3. What was fixed, with the new length and the full paths of the new files.
4. What to listen to, with times: the unexplained dips and silences only. The script says which file its times are on; use
   the cut file's when there is one.
5. What to do differently next time, such as centring the crossfader.

Leave out what is normal. If a chart tool is at hand, the line with the LUFS of each minute makes a good one; its minutes
are the recording's, not the cut file's.
