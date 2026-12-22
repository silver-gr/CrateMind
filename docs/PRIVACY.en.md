[Ελληνικά](PRIVACY.md) · **English**

# Privacy

CrateMind runs on your computer. Your collection, ratings, sets, cues and settings stay in the app's data folder. There is no CrateMind account, no advertising and no usage statistics, and the desktop app does not let its page load anything from the internet (fonts and images are inside the app).

## What leaves your computer, and when

**Updates, on the Mac and on Windows.** About ten seconds after each start, and then once a day while the app stays open (an hour later, if the check failed), the app asks GitHub whether a newer version exists if automatic checking is enabled. Checks and downloads use the following endpoints.

- On Windows it asks `api.github.com` for the releases of `github.com/silver-gr/CrateMind` and downloads from `github.com`, which hands the download to GitHub's file servers (`objects.githubusercontent.com` or `release-assets.githubusercontent.com`).
- On the Mac it reads `https://github.com/silver-gr/CrateMind/releases/latest/download/latest.json` and downloads the update from `github.com`, which also serves the files from those same servers. The old daily check on `api.github.com` no longer happens.

The requests have no content and do not say which version you have: GitHub sees your IP address, as with any download, and the name of the program making the request (`ureq` on Windows, `tauri-plugin-updater` on the Mac, with its version); nothing from your collection or your computer. Both «Αυτόματος έλεγχος για ενημερώσεις» (Automatically check for updates) and «Αυτόματη λήψη ενημερώσεων» (Automatically download updates) are on by default in Settings › «Σύστημα» (System) › «Ενημερώσεις» (Updates). With automatic checks off, the app checks when you press «Έλεγχος τώρα» (Check now). With automatic downloads off, it requests the file when you click the update in the top bar or «Λήψη και εγκατάσταση» (Download and install) in Settings. Changes to automatic downloads apply from the next check. Installing a downloaded update requires no new request.

**Artist research, only when you start it.** The research sends to the AI provider you have set in «Ρυθμίσεις» › «Ανάλυση» (Analysis) › «Μοντέλο AI» (AI model) the artist's name, their other names and up to five of their tracks from your collection (title, artist, genre, album, label). The provider searches the web and keeps whatever its own terms provide for. «Δοκιμή σύνδεσης» (Test connection) on the same page sends one request, with the key, to the address written in the form, even if you have not saved it; it asks only for the list of models and sends nothing from your collection. With no provider set up and no test, nothing is sent. The API key stays only on your computer and goes only to the provider address you have written.

**Store searches, only on your own click.** In «Λίστα αντικατάστασης» (Replace list; «Αρχεία» › «Ποιότητα») every file has search links for Bandcamp (`bandcamp.com/search`), Beatport (`www.beatport.com/search`), Juno Download (`www.junodownload.com/search`), Traxsource (`www.traxsource.com/search`) and SoundCloud (`soundcloud.com/search`). The app sends nothing by itself: when you press a link, your browser opens a search for that track's artist and title, and the store sees those words, your IP address and whatever your browser sends to any page.

**MilkDrop presets, only when you press a download button.** In Settings › «Εμφάνιση» (Appearance) › «MilkDrop» the three download buttons fetch a pack of presets or images from `codeload.github.com` (the repositories `projectM-visualizer/presets-milkdrop-original`, `projectM-visualizer/presets-cream-of-the-crop` and `projectM-visualizer/presets-milkdrop-texture-pack`, at a fixed commit). The request has no content: GitHub sees your IP address, as with any download.

**Installation on Windows.** If Microsoft WebView2 is missing from the computer, the installer downloads it from Microsoft.

The desktop app never sends audio, file paths, ratings or your play history file.

A recording's «Πακέτο για YouTube» (YouTube package: the tracklist with times and the MP4 video) is made on your computer, in the export folder, and is not uploaded anywhere: you upload it to YouTube yourself, if you want to. Your own graphics for the video (pictures and moving files) stay in the app's data folder on this computer and are removed with «Αφαίρεση» (Remove).

**Now playing for streams: nothing leaves.** The switch in «Ρυθμίσεις» › «Σύστημα» › «Now playing για streams» (Now playing for streams; off by default) writes the artist, title, BPM, key, deck and start time of the track being heard into two files in the export folder (`now-playing.txt`, `now-playing.json`). The app sends them nowhere; they are read by whatever program on your computer you point at them (OBS, for example), and what that program does with them is up to it.

**Music-service files: nothing leaves.** «Εισαγωγή αρχείου…» (Import a file) in «Πηγές» reads a file you downloaded yourself (an Exportify CSV or ZIP, a SoundCloud export JSON, a TuneMyMusic CSV) on your computer and adds its tracks and lists to the sources catalogue. Nothing is downloaded and nothing is sent. The names you give the accounts stay in `streaming-settings.json` in the app's data folder, outside every backup and transfer; the catalogue also keeps each list's account name, so that name goes into backups with it.

**«Πού το έχω» (Where I have it): nothing leaves.** The page only reads the sources catalogue on your computer and writes nothing. A ✓ with a link opens the track's page on the service, in your browser, only when you click it; the browser then talks to the service as with any link.

**«Ζωντανές λίστες» (Live lists): only if you connect YouTube or Spotify yourself.** Until you connect something, the page asks the internet for nothing. You connect through a developer app of your own at Google or Spotify, directly between your computer and the service: CrateMind has no server, and nobody else sees your data. For YouTube the app uses YouTube API Services; the [YouTube Terms of Service](https://www.youtube.com/t/terms) and the [Google Privacy Policy](https://policies.google.com/privacy) apply.

- **What it reads.** The name and the id of your account or channel, your Likes and your playlists, whichever of the two you choose, and for each track its title, channel or artist, length, link, album and ISRC (Spotify) and category (YouTube). A video's description is read only to tell whether it is music, and is not kept. The permission is read-only: CrateMind cannot change anything in your account. It asks only when you press «Σύνδεση» (Connect), «Ενημέρωση» (Update) or «Συνέχεια» (Continue), never by itself.
- **Whom it talks to.** YouTube: `accounts.google.com` in your browser, `oauth2.googleapis.com` and `www.googleapis.com`. Spotify: `accounts.spotify.com` and `api.spotify.com`.
- **What it does with them.** It compares them with your files, on your computer, so that you see what you already have. It shows them only on «Ζωντανές λίστες» and on a track's card («Άλλες πηγές», Other sources). Nothing from your collection is sent, and neither are your answers.
- **What it keeps, and for how long.** What the service answered stays in one file, `cache/streaming.sqlite` in the app's data folder, outside every backup, export and transfer of CrateMind. Each list is deleted 30 days after it was last updated. If the app stays closed for longer, it is deleted as soon as you open it, and is shown nowhere in the meantime. The file has no encryption of its own: your disk's encryption protects it, and the backups your computer makes itself (Time Machine, for example) may include it. Your «Ναι» (Yes) and «Όχι» (No) answers to a likely match stay there until you disconnect, also when the list has been deleted. An answer holds no title, link or file location, only fingerprints of the track and of the file, and the file's length.
- **Passwords.** The sign-in token, Google's client secret and, after your first answer, the key that hides which tracks your answers are about stay in the system's password store (Keychain on the Mac, Credential Manager on Windows), in entries that begin with `CrateMind/`. They are never written to a file, a log or a message. The Mac may ask whether CrateMind may use them, right after you pressed a button on «Ζωντανές λίστες»; at any other moment, refuse.
- **How it stops.** «Αποσύνδεση…» (Disconnect) in the service's «⋯» menu deletes its lists, answers and passwords, and for YouTube asks Google to revoke the permission. You can also remove the permission yourself: for Google under [your account's connected apps](https://security.google.com/settings/security/permissions), for Spotify under [your account's apps](https://www.spotify.com/account/apps/), where you have to do it yourself, because Spotify gives apps no way to ask for it.
- **Questions.** For anything about this data, open an [issue on GitHub](https://github.com/silver-gr/CrateMind/issues/new/choose), without personal details: issues are public.

**Mix logging.** Deck and mixer actions, artists, titles, keys, beatgrids and links to play history stay in the app data folder. Logging and the numerical report work locally.

**Written mix debrief.** The separate «Γραπτός απολογισμός» (Written debrief) switch under Settings › «Ανάλυση» (Analysis) › «Μοντέλο AI» (AI model) appears only with a configured provider and starts off. Enabling it and opening a preview send nothing to the provider. In «Ιστορικό» (History) › «Απολογισμός μίξης» (Mix debrief) › «Γραπτός απολογισμός» you see the destination address, model, instructions and complete request. The API key authenticates the connection and stays hidden in the preview.

Only when you click «Αποστολή στο μοντέλο» (Send to model) does the provider receive available measurements per transition for the selected session (without changes no one can hear), including relative times and which deck was heard first, and artist names and titles verified against tags. Names inferred from files or folders are omitted. No audio, paths, internal identifiers, raw log or other sessions are sent. Each send requires fresh confirmation. The provider’s own terms govern its retention of that data.

The text is saved locally alongside the measurements. «Διαγραφή καταγραφής» (Delete log) also deletes the related text. Local backups include both. Restore can bring back deleted files and preserves current versions. Collection transfers and metadata exports exclude both.

**OSC output: nothing leaves the computer.** The switch in «Ρυθμίσεις» › «Σύστημα» › «Έξοδος OSC» (OSC output; off by default) sends the state of the two decks (title, artist, BPM, key, whether it plays, position, length, beat, the part of the track, level on the master, loop) as OSC messages over UDP to the address 127.0.0.1, that is, only to the same computer, on the port you set. The app sends them to no other address; they are read by whatever program on your computer listens on that port, and what that program does with them is up to it.

## Log files

The log files stay in the `logs` folder of the data folder and are not sent anywhere. If you attach them to a problem report, look at them first: they may contain file paths from your computer.

## The web runner (for developers)

When you run CrateMind from the source code (backend and Vite), there are additional optional BPM checks. ReccoBeats is on by default and receives a 30-second excerpt as MP3, only from tracks where the local analyses disagree. GetSongBPM and Cyanite work only with your own key. The desktop app keeps all of them off.
