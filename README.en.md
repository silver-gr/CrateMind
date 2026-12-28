[Ελληνικά](README.md) · **English**

<div align="center">

<a href="https://github.com/silver-gr/CrateMind/releases/latest"><img src="docs/images/release-1.4-lovely-dreams.webp" alt="CrateMind 1.4 «Lovely Dreams»: the release banner, with the CrateMind icon" width="860"></a>

# CrateMind

**Get to know your collection, build sets and mix on two decks.**

Free software for DJs who prepare at home. For Mac and Windows, with no account and no cloud.

<img src="docs/images/set-builder.jpg" alt="«Χτίσιμο set» (Set building): the candidate tracks on the left, the set in the middle with the transition between every two tracks, the set's story and curves on the right, the two decks and the mixer at the bottom" width="860">

[![Latest release](https://img.shields.io/github/v/release/silver-gr/CrateMind?label=release&color=763ebd)](https://github.com/silver-gr/CrateMind/releases/latest)
[![Licence GPL-3.0-only](https://img.shields.io/badge/licence-GPL--3.0--only-763ebd)](LICENSE)
[![For macOS and Windows](https://img.shields.io/badge/platform-macOS_%C2%B7_Windows-763ebd)](#installation)
![Interface: Greek](https://img.shields.io/badge/interface-Greek-763ebd)
![Built with Tauri 2, React and Python](https://img.shields.io/badge/built_with-Tauri_2_%C2%B7_React_%C2%B7_Python-763ebd)

[Installation](#installation) · [Features](#features) · [First minutes](#the-first-ten-minutes) · [Screenshots](#screenshots) · [Limits](#limits) · [Documentation](#documentation) · [Help](#help)

</div>

CrateMind reads your music, measures BPM, key and beatgrid, and lets you rate every track in your own way. Then it helps you build sets with suggestions that explain why, and plays them on two decks with a mixer, with or without a controller. It was made for psytrance, but it works with whatever music you have. **The app's interface is in Greek only;** this page and the user guides are also in English.

## Features

<table>
  <tr>
    <td width="50%" valign="top"><b>Your whole collection in one list</b><br>Reads MP3, FLAC, WAV, AIFF, M4A, OGG and Opus. Search with filters such as <code>energy:7+ bpm:140-150</code>, crates, duplicates and play history.</td>
    <td width="50%" valign="top"><b>Analysis on your computer</b><br>Its own BPM, key and beatgrid, the track's structure with phrases, and loudness (LUFS). All of the analysis runs locally.</td>
  </tr>
  <tr>
    <td valign="top"><b>Rating in your own way</b><br>Status, role in the set, energy, darkness, melody and sub-genre. With the mouse, with the keyboard or with the controller's pads.</td>
    <td valign="top"><b>Suggestions that explain themselves</b><br>The next track, or a bridge between two, with the reasons beside it. It is not “AI”: it is a transparent score from tempo, key, genre and your own notes.</td>
  </tr>
  <tr>
    <td valign="top"><b>The set as one mix</b><br>Energy curves, warnings and transitions you listen to and adjust. The whole set plays from start to end, and «Automix» keeps going with suggestions from your collection.</td>
    <td valign="top"><b>Two decks and a mixer</b><br>EQ, filter, Sync, key lock, loops, hot cues, quantize and 68 effects, with waveforms that show the beatgrid and the structure.</td>
  </tr>
  <tr>
    <td valign="top"><b>Loudness and recording</b><br>Auto Gain with a target you set, a safety limiter and a Maximizer on the master. «REC» records your mix to WAV or AAC.</td>
    <td valign="top"><b>Controller and «Οπτικά» (Visuals)</b><br>Numark Mixtrack Platinum FX and Pioneer DJ DDJ-FLX4 (the second has not been tried on a real controller yet). «Οπτικά» plays MilkDrop on a second screen.</td>
  </tr>
</table>

The full list, with the names of the buttons and settings: [All features](docs/FEATURES.en.md).

## Your music stays as it is

- **The scan only reads.** CrateMind does not delete, move or write to the tags of your audio files.
- **It shows you the duplicates; it deletes none.** «Αφαίρεση από τη συλλογή» (Remove from the collection) takes a track out of CrateMind's list only, and the file stays where it was.
- **It does not touch the files of other DJ programs.** The import from djay Pro and Traktor is optional and only reads.
- **Exports and recordings are written to the export folder,** never inside your music folders.
- **It keeps backups of its own data:** one before every upgrade of its database, and one on every day you open it.

For your audio files you need a backup of your own. What every 1.x version promises about your data: [Compatibility](docs/COMPATIBILITY.en.md).

## Installation

Download the app from the [latest release's page on GitHub](https://github.com/silver-gr/CrateMind/releases/latest), under «Assets».

| | Mac | Windows |
|---|---|---|
| **Needs** | macOS 15 or later, on a Mac with Apple Silicon (M1 or later) | 64-bit Windows (x64) |
| **File** | the one that ends in `-mac-arm64.dmg` | the one that ends in `-win-Setup.exe` |
| **Installing** | Open it and drag the app into Applications | Open it: one click, with no administrator rights |
| **First start** | It is signed and notarized: macOS only asks whether you want to open an app from the internet | The installer has no digital signature: in SmartScreen choose «Περισσότερες πληροφορίες» (More info) and then «Εκτέλεση οπωσδήποτε» (Run anyway) |

There is no version for Linux or for Intel Macs. The screen needs at least 1920 × 1080, or a MacBook's own screen at its default scaling: CrateMind is tested in a window of 1440 × 900 or larger. On Windows, a 1920 × 1080 screen scaled to 125% or 150% gives a smaller window than that.

### Updates

The app updates itself. About ten seconds after each start, and then once a day, it asks GitHub whether a newer version exists. It downloads it and installs it when you close CrateMind, and your collection and settings are not touched. On the Mac it updates once you have moved it to Applications, not while you run it from the DMG.

The «Αυτόματος έλεγχος για ενημερώσεις» (Automatically check for updates) and «Αυτόματη λήψη ενημερώσεων» (Automatically download updates) switches are in Settings › «Γενικά» (General) › «Ενημερώσεις» (Updates). All the details: [Desktop and web](docs/FEATURES.en.md#desktop-and-web).

## The first ten minutes

1. **Choose «DJ»** at «Πώς θα χρησιμοποιήσεις το CrateMind;» (How will you use CrateMind?).
2. **Point it at your music.** Press «Επιλογή φακέλου…» (Choose folder…), pick a BPM range (if you are not sure, keep «Μικτό 4/4» (Mixed 4/4)) and press «Έναρξη σάρωσης» (Start scan).
3. **Let it read.** Tracks appear in «Αρχεία» (Files) as the scan goes on. The analysis of a large collection takes hours, and you do not need to wait for it.
4. **Listen and rate.** Click a track and give it a status, a role and an energy in «Αξιολόγηση track» (Track rating). Every press is saved at once.
5. **Mix.** «→ A» and «→ B» load the two decks. Press play and Sync, and cross over with the crossfader.
6. **Build a set.** Add tracks from «Αρχεία» with a right-click, and in «Sets» press «Πρότεινε επόμενο track» (Suggest next track): every suggestion says why it fits.

All of this step by step, together with the controller, recording and backups: [«Πρώτα βήματα» (First steps)](docs/FIRST_STEPS.en.md). The same guide also opens inside the app, from ⌘K (Ctrl+K on Windows).

## Screenshots

<table>
  <tr>
    <td colspan="4" align="center"><img src="docs/images/deck-lanes.jpg" alt="The two waveforms with beatgrid and structure, and below them the row with each deck's BPM, key and time"><br><b>Waveforms.</b> Beatgrid, bar numbers and the track's structure («Break», «Μπάσο» (Bass)).</td>
  </tr>
  <tr>
    <td colspan="2" width="50%" align="center" valign="top"><img src="docs/images/set-focus.jpg" alt="«Χτίσιμο set» (Set building) without side panels, with both decks playing"><br><b>«Χτίσιμο set» (Set building) in focus.</b> The set and the decks, with the transition between every two tracks.</td>
    <td colspan="2" width="50%" align="center" valign="top"><img src="docs/images/decks-mixer.jpg" alt="The two decks with their pads and the mixer between them"><br><b>Decks and mixer.</b> The pads jump back or forward, or rate the track that is playing.<br><br><img src="docs/images/listening-level.jpg" alt="«Ένταση ακρόασης» (Listening level): the Maximizer with a loudness target and a ceiling, a level meter, Auto Gain and the Audio Limiter"><br><b>«Ένταση ακρόασης» (Listening level).</b> Maximizer, Auto Gain and limiter.</td>
  </tr>
  <tr>
    <td width="25%" align="center" valign="top"><img src="docs/images/library.jpg" alt="«Αρχεία» (Files): tracks with cover, artist and their status"><br><b>«Αρχεία» (Files).</b> Every track with its status.</td>
    <td width="25%" align="center" valign="top"><img src="docs/images/track-card.jpg" alt="The «Track» column with key, BPM, LUFS, sub-genre and «Αξιολόγηση track» (Track rating)"><br><b>«Track».</b> Key, BPM, loudness and your rating.</td>
    <td width="25%" align="center" valign="top"><img src="docs/images/subgenres.jpg" alt="The list of sub-genres, with BPM range and description"><br><b>Sub-genres.</b> The psytrance sub-genres, with their BPM range.</td>
    <td width="25%" align="center" valign="top"><img src="docs/images/fx-list.jpg" alt="A deck's list of effects, with search"><br><b>Effects.</b> 68 effects, with search.</td>
  </tr>
</table>

The screenshots are from version 1.0; the layout has changed in places since.

## Limits

- **For home, not for the booth.** There is no headphone output (cueing) yet: the «CUE GAIN» and «CUE MIX» knobs are visible, but they do not change the sound.
- **It plays your files, not streaming,** and it is not a tag editor.
- **Your ratings stay in CrateMind.** A set leaves as a list (M3U8, CSV, Markdown) or as XML for Rekordbox, which has not been tried in Rekordbox itself yet. Playlists from other programs come in as M3U8 or UTF-8 M3U.
- **The beatgrid can be corrected only as to the first beat of the bar** (the DOWNBEAT tool). There is no fine shift or correction of its tempo.
- **Two controllers, only in the desktop app.** The DDJ-FLX4 and some of the Mixtrack's pad modes have not been tried on a real controller yet.
- **A track over about 18 minutes** plays in the simple player, without pitch, key lock, loop and Sync.
- **Greek only,** with a few words in English (BPM, beatgrid, tag, export).

All the limits, feature by feature: [Limitations](docs/FEATURES.en.md#limitations).

## Documentation

| Guide | Contents |
|---|---|
| [First steps](docs/FIRST_STEPS.en.md) | From installation to the first set and the first recording |
| [Automix and transitions](docs/TRANSITIONS.en.md) | What Automix does, the types of transition and how to change them with the bars |
| [All features](docs/FEATURES.en.md) | Every feature and its limits, with the app's names |
| [Compatibility](docs/COMPATIBILITY.en.md) | What 1.x promises about your collection, transfer bundles and settings |
| [Privacy](docs/PRIVACY.en.md) | What leaves your computer, and when |
| [Search](docs/SEARCH_SYNTAX.md) | The full syntax: fields, ranges, `OR`, `sort:`, `limit:` |
| [Loudness](docs/LOUDNESS_GUIDE.md) | Auto Gain, limiter and Maximizer |
| [Beatgrid](docs/BEATGRID_DETECTION.md), [key](docs/KEY_DETECTION.md), [structure](docs/TRACK_STRUCTURE.md) | How the analysis works: method, measured accuracy, limits |
| [Desktop app](docs/TAURI_DESKTOP_OPERATIONS.md) | Build and checks |
| [Ideas](docs/ROADMAP_AND_IDEAS.md) | Long-term ideas |

The app's terms in plain Greek: «Λεξικό όρων» (Glossary), inside the app (⌘K or Ctrl+K, and type «λεξικό» (glossary)).

## Help

- **Something does not work?** Open an [issue on GitHub](https://github.com/silver-gr/CrateMind/issues/new/choose) with the “Problem (English)” template. Write the version (in «Σχετικά με το CrateMind» (About CrateMind)), your system and what happened.
- **The log files help a lot:** Settings › «Γενικά» (General) › «Άνοιγμα φακέλου logs» (Open logs folder). Look through them before you attach them, because they may contain paths of your files.
- **A security problem?** Do not open a public issue: see [`SECURITY.en.md`](SECURITY.en.md).
- **Privacy.** The app checks GitHub for updates. If you connect YouTube or Spotify yourself in «Ζωντανές λίστες» (Live lists), it reads your lists from there and writes nothing. If you configure an AI provider, you can request artist research or separately approve a written mix debrief. See [what leaves your computer and when](docs/PRIVACY.en.md).

CrateMind is made by one person: answers come as quickly as possible, with no guaranteed time.

## For developers

A Python (FastAPI) backend and a React frontend, which the desktop app (Tauri 2, in the `native/` folder) wraps into one package. For development they run together in the browser: you need Python ≥ 3.12 with [uv](https://docs.astral.sh/uv/), [bun](https://bun.sh/) and `ffmpeg` on `PATH`.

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

Checks: `uv run pytest` in `backend/`, `bun test` and `bun run build` in `frontend/`. The architecture and the data-safety principle are in [`AGENTS.md`](AGENTS.md), the design system in [`DESIGN.md`](DESIGN.md), the desktop app's build in [`docs/TAURI_DESKTOP_OPERATIONS.md`](docs/TAURI_DESKTOP_OPERATIONS.md), and the remaining settings in `.env.example`.

## Licence

CrateMind is free software under the [GPL-3.0](LICENSE) licence (GPL-3.0-only), with no warranty of any kind. It contains components from [React Bits](https://github.com/DavidHDev/react-bits), with their author's permission ([details](frontend/public/licenses/react-bits-permission.txt)). The desktop app also contains third-party packages and tools: their licences and the links to their source code are in `NOTICES.txt` and in the `licenses/` folder inside the app.
