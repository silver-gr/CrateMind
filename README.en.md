[Ελληνικά](README.md) · **English**

# CrateMind

*CrateMind's interface is in Greek only; this page and the user guides are also in English.*

**The app is in Greek only.** CrateMind is a program for DJs who prepare and practise at home: it reads your music, measures BPM, key and beatgrid, lets you rate every track in your own way, helps you build sets with suggestions that explain why, and plays them on two decks with a mixer, with or without a controller.

<p align="center">
  <img src="media-assets/cratemind-symbol.svg" alt="The CrateMind symbol" width="96">
</p>

![«Χτίσιμο set» (Set building): the candidate tracks on the left, the set in the middle with the transition between every two tracks, the set's story and curves on the right, the two decks and the mixer at the bottom](docs/images/set-builder.jpg)

## Who it is for

- For any DJ at home. It was made for psytrance (sub-genres, BPM ranges, energy judged within the track's own genre), but it also works for house, techno, trance, drum & bass, downtempo and whatever else you have.
- For preparation: getting to know your collection, rating tracks, finding what goes with what, building and listening to a set, practising mixes, recording a mix.
- With or without a controller. Two controllers are supported: the Numark Mixtrack Platinum FX and the Pioneer DJ DDJ-FLX4 (the DDJ-FLX4 has not been tried on a real controller yet).
- For one person on one computer: no account, no cloud.

## What it is not

- **It is not a program for playing live in the booth.** It has no headphone output (cueing) yet: the «CUE GAIN» and «CUE MIX» knobs are visible, but they do not change the sound. To play for a crowd, keep the DJ program you already trust.
- **It does not carry your ratings over to other programs.** Ratings, roles, cues and sets stay inside CrateMind. A set leaves only as a list (M3U, CSV or Markdown).
- **It is not a tag editor.** It writes nothing inside your files (see below).
- **It does not play music from streaming services.** It plays the files you have on your computer or on an external drive.

## What it never does to your music

- It does not delete, move or write to the tags of your audio files. The scan only reads.
- It does not write to, move or lock the files of other DJ programs. The beatgrid and key import from djay Pro and the key import from Traktor are optional and only read: djay's database and Traktor's collection are read from a private copy.
- It finds duplicates and shows them to you; it deletes none.
- «Αφαίρεση από τη συλλογή» (Remove from the collection) takes tracks out of CrateMind's list only. The file stays where it was.
- Exports and recordings are written to the export folder: the app's own folder or whichever one you choose in Settings, never inside your music folders.
- Before every upgrade of its database it first keeps a full backup of its data, and on every day you open it, it keeps one more (the last three, or as many as you set, up to seven).

CrateMind keeps copies of its own data, not of your music: for your audio files you need a backup of your own. What every 1.x version promises about your data: [`docs/COMPATIBILITY.en.md`](docs/COMPATIBILITY.en.md).

## Installation

Download the app from the [latest release's page on GitHub](https://github.com/silver-gr/CrateMind/releases/latest), under «Assets».

### Mac

- It needs macOS 15 or later on a Mac with Apple Silicon (M1 or later). Macs with an Intel processor are not supported.
- Download the file that ends in `-mac-arm64.dmg`, open it and drag the app into Applications. It is signed and has passed Apple's check (notarized): the first time, macOS only asks whether you want to open an app downloaded from the internet.
- The app updates itself (see [Updates](#updates) below) unless you run it straight from the DMG, or from the temporary place macOS runs a downloaded app from until you move it: then it does not update, and Settings tells you to move it to Applications.
- If you still have the old «CrateMind Preview» (up to and including 0.10), the new one installs beside it as «CrateMind» and opens the same collection. Delete the old one from Applications; your collection is not touched.

### Windows

- It needs 64-bit Windows (x64).
- Download the file that ends in `-win-Setup.exe` and open it. Installation takes one click, into your own account, with no administrator rights, and the app opens by itself.
- The installer has no digital signature, so SmartScreen will warn you: choose «Περισσότερες πληροφορίες» (More info) and then «Εκτέλεση οπωσδήποτε» (Run anyway).

There is no Linux version.

### Screen

- Minimum supported resolution: 1920 × 1080, or a MacBook's own screen at its default scaling. CrateMind is tested in a window of 1440 × 900 or larger; a smaller window opens, but not everything fits (the set beside the list, for example).
- On Windows, display scaling takes room away: a 1920 × 1080 screen at 125% or 150% gives a window smaller than 1440 × 900.

### Updates

- About ten seconds after each start, and then once a day while it stays open, the app asks GitHub whether a newer version exists. The top bar shows «v1.0.1 διαθέσιμη · αναβάθμιση;» (v1.0.1 available · upgrade?) when the version is found and once the download finishes, and «v1.0.1 · λήψη 42%» (v1.0.1 · downloading 42%) during the download. When an analysis or scan is shown, the update moves to the left of Search and shows the version or percentage.
- A downloaded update installs when you close CrateMind. Click the update in the top bar or «Εγκατάσταση τώρα» (Install now) to close, install and reopen the app. If REC is recording, the install action waits for another click. If a deck holds a track or a scan or analysis is running, the app asks before closing.
- Your collection and your settings are not touched.
- Settings › «Σύστημα» (System) › «Ενημερώσεις» (Updates) shows the time and result of the last check. Both «Αυτόματος έλεγχος για ενημερώσεις» (Automatically check for updates) and «Αυτόματη λήψη ενημερώσεων» (Automatically download updates) are on by default. «Έλεγχος τώρα» (Check now) works with automatic checks off. With automatic downloads off, the new version waits. Click it in the top bar or choose «Λήψη και εγκατάσταση» (Download and install) to download, close, install and restart. Changes to automatic downloads apply from the next check.
- Mac: if installing needs the Mac's administrator password (for example, another user put the app in Applications), the update stays available after an ordinary close. The password prompt appears when you start the install from the top bar or with «Λήψη και εγκατάσταση» (Download and install) or «Εγκατάσταση τώρα» (Install now) in Settings.
- Test versions (with «rc» in the name) never arrive by themselves, on the Mac or on Windows: you install them by hand. A Mac with a version up to and including 1.0.0-rc.1 also moves to a newer one by hand once, because the old app only gave a notice.

## The first ten minutes

1. **Open the app.** At «Πώς θα χρησιμοποιήσεις το CrateMind;» (How will you use CrateMind?) choose «DJ». («Μουσικοθεραπεία» (Music therapy) is a second profile, for another use.)
2. **Point it at your music.** At «Πρόσθεσε τη μουσική σου» (Add your music) press «Επιλογή φακέλου…» (Choose folder…), pick the BPM range that suits your music (if you are not sure, keep «Μικτό 4/4» (Mixed 4/4)) and press «Έναρξη σάρωσης» (Start scan). The app closes for a few seconds and opens again with your folder.
3. **Let it read.** First the scan finds the tracks (quickly), then the analysis measures BPM, key, beatgrid and structure (in a large collection it takes hours). You do not need to wait: tracks appear in «Αρχεία» (Files) as the scan goes on, and the progress shows in the top bar.
4. **Listen and rate.** In «Αρχεία», click a track to see it in the «Track» column on the right. In «Αξιολόγηση track» (Track rating) give it a status, role, energy, darkness and melody. Every press is saved at once.
5. **Load two tracks.** With «→ A» and «→ B» in the «Track» column the tracks go to the two decks. Press play, Sync, and mix with the crossfader.
6. **Build a set.** In «Sets» make a set, add tracks and press «Πρότεινε επόμενο track» (Suggest next track): every suggestion says why it fits.

All of this step by step, together with the controller, recording and backups: [«Πρώτα βήματα» (First steps)](docs/FIRST_STEPS.en.md). The same guide also opens inside the app, in its own window: from ⌘K, from Settings › «Γενικά» (General), or, on the Mac, from the «Βοήθεια» (Help) menu.

## What it does, in brief

- **Collection:** reads MP3, FLAC, WAV, AIFF, M4A, OGG and Opus (an AIFF without a title or artist in its ID3 tags gives its own NAME and AUTH fields). Search with filters (`energy:7+ bpm:140-150 status:approved`, the full syntax in [`docs/SEARCH_SYNTAX.md`](docs/SEARCH_SYNTAX.md)), ready filters, crates, duplicates, play history.
- **Start in «Αρχεία» (Files).** Use the vertical bar to open «Αξιολόγηση» (Rating) or the active set beside the track list. Press «Automix» in the top bar to keep mixing with suggestions from your collection.
- **Playlist import.** In «Αρχεία» (Files), open the «Sets» column from the vertical bar. Click «Crates» beside the set name, then «Εισαγωγή M3U8» (Import M3U8). A set keeps the order and repeats. A crate lists each matched track once.
- **Analysis:** its own BPM, key, beatgrid and structure (bass entrances and stops, changes in sound and phrase lines every 8 bars), and loudness (LUFS). Everything happens on your computer. The BPM range the analysis looks in is changed in Settings › «Ανάλυση» (Analysis) › «Εύρος BPM ανάλυσης» (Analysis BPM range), and separately for each folder in Settings › «Συλλογή» (Collection) › «Συνδεδεμένοι φάκελοι» (Connected folders). Tracks already analysed keep their BPM; to measure them again with another range, right-click tracks or a crate › «Ανάλυση» (BPM analysis…).
- **Rating:** status, role in the set, energy, darkness, melody, sub-genre, voice, notes. With the mouse, with the keyboard in «Χαρακτηρισμός tracks» (Track tagging), or with the controller's pads.
- **Sets:** suggestions for the next track or for a bridge track between two, with their reasons (it is not “AI”: it is a transparent score from tempo, key, genre and your own notes). Energy curves, warnings, transitions you listen to and adjust, and playback of the whole set as one mix.
- **Two decks and a mixer:** EQ, filter, Sync, key lock, loops, hot cues, quantize, 68 effects, waveforms with beatgrid, Auto Gain with an adjustable target, a safety limiter and a Maximizer on the master, and recording of the master to WAV or AAC.
- **«Οπτικά» (Visuals) on a second screen.** Open Visuals with ⌘⇧O (Ctrl+Shift+O on Windows) and press W for a separate window. In MilkDrop, press B to browse presets.

The full list, with the names of the buttons and settings: [`docs/FEATURES.en.md`](docs/FEATURES.en.md). The app's terms in plain Greek: «Λεξικό όρων» (Glossary), inside the app (⌘K or Ctrl+K, and type «λεξικό» (glossary)).

## What it looks like

**«Αρχεία» and the «Track» column.** Every track with its status. In the single «Track» column on the right, the round cover sits beside the title and artist. Key, BPM, loudness (LUFS) and mix readiness appear below. «Αξιολόγηση track» (Track rating) stays open, with «Υποείδος» (Sub-genre) and rating bands that save with one press. Open «Λεπτομέρειες» (Details) for notes and file information. The screenshots show an earlier layout.

<p>
  <img src="docs/images/library.jpg" alt="«Αρχεία» (Files): tracks with cover, artist and their status" width="317">
  <img src="docs/images/track-card.jpg" alt="Earlier «Track» layout with key, BPM, LUFS, sub-genre and «Αξιολόγηση track» (Track rating)" width="300">
</p>

**The two decks' waveforms,** with beatgrid, bar numbers and the track's structure («Break», «Μπάσο» (Bass)). Below them each deck's details and the views of «Αρχεία».

![The two waveforms with beatgrid and structure, the row with each deck's BPM, key and time, and the views of «Αρχεία» (Files)](docs/images/deck-lanes.jpg)

**Decks and mixer.** Here Deck A's pads go 4 to 32 bars back or forward, and Deck B's rate the track that is playing (energy and melody).

![The two decks with their pads and the mixer between them](docs/images/decks-mixer.jpg)

**«Χτίσιμο set» in focus:** only the set and the decks, with the transition and the BPM difference between every two tracks.

![«Χτίσιμο set» (Set building) without side panels, with both decks playing](docs/images/set-focus.jpg)

**Sub-genres, effects and loudness.** The psytrance sub-genres with their BPM range and a description, the list of effects with search, and «Ένταση ακρόασης» (Listening level) with the Maximizer, Auto Gain and the limiter.

<p>
  <img src="docs/images/subgenres.jpg" alt="The list of sub-genres, with BPM range and description" width="280">
  <img src="docs/images/fx-list.jpg" alt="A deck's list of effects, with search" width="322">
</p>

![«Ένταση ακρόασης» (Listening level): the Maximizer with a loudness target and a ceiling, a level meter, Auto Gain and the Audio Limiter](docs/images/listening-level.jpg)

## Limits

- There is no headphone output (cueing) yet.
- To bring in playlists from Traktor or rekordbox, export them as M3U8 or UTF-8 M3U first. CrateMind matches only tracks already in your collection.
- The beatgrid can be corrected only as to the first beat of the bar (the DOWNBEAT tool): there is no fine shift or correction of its tempo.
- Two controllers, and only in the desktop app: the Numark Mixtrack Platinum FX and the Pioneer DJ DDJ-FLX4. The DDJ-FLX4 has not been tried on a real controller yet, on the Mac or on Windows: it was built from the maker's official MIDI list and from Mixxx's mapping. With both plugged in, the Mixtrack is the one used. On the Mixtrack, the «Άλματα» (Jumps) pad mode (FADER CUTS), Shift on the «Κατάσταση» (Status) pads (SAMPLE), the layout of «Βαθμολόγηση» (Rating) (AUTO LOOP), jog nudge and the effects' sliders from the BEATS knob have not been tried on the controller itself yet.
- The app is in Greek only, and a few words stay in English (BPM, beatgrid, tag, export).
- There is no version for Linux or for Intel Macs.
- The Mac app's self-update has not yet been tried end to end on a real Mac; the update archive is checked in every CI build. On Windows, the update states in the top bar and «Εγκατάσταση τώρα» (Install now) were tried on a real computer with a test update from a local folder (install and reopen); the question when a deck holds a track and the refusal while «REC» records have not been tried there yet.
- Recording does not start with less than 2 GB free in the export folder, and stops by itself only when the disk is almost full; the file is kept up to that point. A WAV goes on without a gap in a new file about every 4 hours; AAC has no such limit. Make a short test recording before a real set.
- On the two decks, a track over about 18 minutes (400 MiB of audio) plays in the simple player, without pitch, key lock, loop and Sync; there, on an audio output with a different sample rate from the file's, short gaps in the sound were measured (a few milliseconds).

Detailed limits per feature: [`docs/FEATURES.en.md#limitations`](docs/FEATURES.en.md#limitations).

## If something does not work

- Open an [issue on GitHub](https://github.com/silver-gr/CrateMind/issues/new/choose) with the “Problem (English)” template. Write the version (in «Σχετικά με το CrateMind» (About CrateMind)), your system and what happened.
- The log files help a lot: Settings › «Σύστημα» › «Άνοιγμα φακέλου logs» (Open logs folder). Look through them before you attach them, because they may contain paths of your files.
- For a security problem do not open a public issue: see [`SECURITY.en.md`](SECURITY.en.md).
- What the app sends off your computer, and when: [`docs/PRIVACY.en.md`](docs/PRIVACY.en.md). In brief: checking for and downloading updates from GitHub, and artist research only if you set up an AI provider yourself.

CrateMind is made by one person: answers come as quickly as possible, with no guaranteed time.

## Documentation

| File | Contents |
|---|---|
| [`docs/FIRST_STEPS.en.md`](docs/FIRST_STEPS.en.md) | «Πρώτα βήματα» (First steps): from installation to the first set and the first recording |
| [`docs/FEATURES.en.md`](docs/FEATURES.en.md) | Every feature and its limits, with the app's names |
| [`docs/COMPATIBILITY.en.md`](docs/COMPATIBILITY.en.md) | What 1.x promises about your collection, transfer bundles and settings |
| [`docs/PRIVACY.en.md`](docs/PRIVACY.en.md) | What leaves your computer, and when |
| [`docs/SEARCH_SYNTAX.md`](docs/SEARCH_SYNTAX.md) | The full search syntax: fields, ranges, `OR`, `sort:`, `limit:` |
| [`docs/BEATGRID_DETECTION.md`](docs/BEATGRID_DETECTION.md) | CrateMind's beatgrid: method, measured accuracy, limits |
| [`docs/KEY_DETECTION.md`](docs/KEY_DETECTION.md) | Key detection: method, measured accuracy, limits |
| [`docs/TRACK_STRUCTURE.md`](docs/TRACK_STRUCTURE.md) | Structure and phrases: method, measurements, limits |
| [`docs/LOUDNESS_GUIDE.md`](docs/LOUDNESS_GUIDE.md) | Auto Gain, limiter and Maximizer |
| [`docs/TAURI_DESKTOP_OPERATIONS.md`](docs/TAURI_DESKTOP_OPERATIONS.md) | Build and checks of the desktop app |
| [`docs/ROADMAP_AND_IDEAS.md`](docs/ROADMAP_AND_IDEAS.md) | Long-term ideas |

## For developers

CrateMind is a Python (FastAPI) backend and a React frontend, which the desktop app (Tauri 2, in the `native/` folder) wraps into one package. For development both run together in the browser: you need Python ≥ 3.12 with [uv](https://docs.astral.sh/uv/), [bun](https://bun.sh/) and, for BPM/key analysis, `ffmpeg` on `PATH`.

```bash
# backend, in one terminal
cd backend
uv sync
cp ../.env.example .env        # set CRATEMIND_LIBRARY_ROOTS to your music folders
uv run uvicorn app.main:app --reload --port 8000

# frontend, in a second terminal
cd frontend
bun install
bun run dev                     # http://localhost:5173, forwards /api to :8000
```

The API documentation is at http://localhost:8000/docs. `ffprobe` (duration, codec) and `fpcalc` (Chromaprint, for duplicates) are optional and are also found on `PATH`; without them the app works, with fewer details and without duplicate detection from the audio. Checks: `uv run pytest` in `backend/`, `bun test` and `bun run build` in `frontend/`. The architecture, the conventions and the data-safety principle are in [`AGENTS.md`](AGENTS.md); the design system in [`DESIGN.md`](DESIGN.md); the desktop app's build in [`docs/TAURI_DESKTOP_OPERATIONS.md`](docs/TAURI_DESKTOP_OPERATIONS.md). On the web the backend answers only to `localhost` and to names you add to `CRATEMIND_ALLOWED_HOSTS`, and refuses writes from another site's page. To open the development frontend under another name (Tailscale, ngrok), put the name in `CRATEMIND_DEV_FRONTS` (in the environment or in `frontend/.env.local`; see `.env.example`).

## Licence

CrateMind is free software under the [GPL-3.0](LICENSE) licence (GPL-3.0-only), with no warranty of any kind. It contains components from [React Bits](https://github.com/DavidHDev/react-bits), with their author's permission ([details](frontend/public/licenses/react-bits-permission.txt)). The desktop app also contains third-party packages and tools: their licences and the links to their source code are in `NOTICES.txt` and in the `licenses/` folder inside the app.
