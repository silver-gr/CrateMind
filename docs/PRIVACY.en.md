[Ελληνικά](PRIVACY.md) · **English**

# Privacy

CrateMind runs on your computer. Your collection, ratings, sets, cues and settings stay in the app's data folder. There is no account, no advertising and no usage statistics, and the desktop app does not let its page load anything from the internet (fonts and images are inside the app).

## What leaves your computer, and when

**Updates, on the Mac and on Windows.** About ten seconds after each start, and then once a day while the app stays open (an hour later, if the check failed), the app asks GitHub whether a newer version exists if automatic checking is enabled. Checks and downloads use the following endpoints.

- On Windows it asks `api.github.com` for the releases of `github.com/silver-gr/CrateMind` and downloads from `github.com`, which hands the download to GitHub's file servers (`objects.githubusercontent.com` or `release-assets.githubusercontent.com`).
- On the Mac it reads `https://github.com/silver-gr/CrateMind/releases/latest/download/latest.json` and downloads the update from `github.com`, which also serves the files from those same servers. The old daily check on `api.github.com` no longer happens.

The requests have no content and do not say which version you have: GitHub sees your IP address, as with any download, and the name of the program making the request (`ureq` on Windows, `tauri-plugin-updater` on the Mac, with its version); nothing from your collection or your computer. Both «Αυτόματος έλεγχος για ενημερώσεις» (Automatically check for updates) and «Αυτόματη λήψη ενημερώσεων» (Automatically download updates) are on by default in Settings › «Σύστημα» (System) › «Ενημερώσεις» (Updates). With automatic checks off, the app checks when you press «Έλεγχος τώρα» (Check now). With automatic downloads off, it requests the file when you click the update in the top bar or «Λήψη και εγκατάσταση» (Download and install) in Settings. Changes to automatic downloads apply from the next check. Installing a downloaded update requires no new request.

**Artist research, only when you start it.** The research sends to the AI provider you have set in «Ρυθμίσεις» › «Ανάλυση» (Analysis) › «Μοντέλο AI» (AI model) the artist's name, their other names and up to five of their tracks from your collection (title, artist, genre, album, label). The provider searches the web and keeps whatever its own terms provide for. «Δοκιμή σύνδεσης» (Test connection) on the same page sends one request, with the key, to the address written in the form, even if you have not saved it; it asks only for the list of models and sends nothing from your collection. With no provider set up and no test, nothing is sent. The API key stays only on your computer and goes only to the provider address you have written.

**Store searches, only on your own click.** In «Λίστα αντικατάστασης» (Replace list; «Αρχεία» › «Ποιότητα») every file has search links for Bandcamp (`bandcamp.com/search`), Beatport (`www.beatport.com/search`), Juno Download (`www.junodownload.com/search`), Traxsource (`www.traxsource.com/search`) and SoundCloud (`soundcloud.com/search`). The app sends nothing by itself: when you press a link, your browser opens a search for that track's artist and title, and the store sees those words, your IP address and whatever your browser sends to any page.

**MilkDrop presets, only when you press a download button.** In Settings › «Εμφάνιση» (Appearance) › «MilkDrop» the three download buttons fetch a pack of presets or images from `codeload.github.com` (the repositories `projectM-visualizer/presets-milkdrop-original`, `projectM-visualizer/presets-cream-of-the-crop` and `projectM-visualizer/presets-milkdrop-texture-pack`, at a fixed commit). The request has no content: GitHub sees your IP address, as with any download.

**Installation on Windows.** If Microsoft WebView2 is missing from the computer, the installer downloads it from Microsoft.

Nothing else leaves: no audio, no file paths, no ratings or history.

A recording's «Πακέτο για YouTube» (YouTube package: the tracklist with times and the MP4 video) is made on your computer, in the export folder, and is not uploaded anywhere: you upload it to YouTube yourself, if you want to. Your own graphics for the video (pictures and moving files) stay in the app's data folder on this computer and are removed with «Αφαίρεση» (Remove).

**Now playing for streams: nothing leaves.** The switch in «Ρυθμίσεις» › «Σύστημα» › «Now playing για streams» (Now playing for streams; off by default) writes the artist, title, BPM, key, deck and start time of the track being heard into two files in the export folder (`now-playing.txt`, `now-playing.json`). The app sends them nowhere; they are read by whatever program on your computer you point at them (OBS, for example), and what that program does with them is up to it.

**Mix logging.** Local files in the app data folder also contain artist, title, key, beatgrid and links to play history. None of these go to a provider. Local backups include mix logs. Restore can bring back missing logs, including deleted ones, and keeps current versions. Collection transfers and metadata exports exclude logs.

**OSC output: nothing leaves the computer.** The switch in «Ρυθμίσεις» › «Σύστημα» › «Έξοδος OSC» (OSC output; off by default) sends the state of the two decks (title, artist, BPM, key, whether it plays, position, length, beat, the part of the track, level on the master, loop) as OSC messages over UDP to the address 127.0.0.1, that is, only to the same computer, on the port you set. The app sends them to no other address; they are read by whatever program on your computer listens on that port, and what that program does with them is up to it.

## Log files

The log files stay in the `logs` folder of the data folder and are not sent anywhere. If you attach them to a problem report, look at them first: they may contain file paths from your computer.

## The web runner (for developers)

When you run CrateMind from the source code (backend and Vite), there are additional optional BPM checks. ReccoBeats is on by default and receives a 30-second excerpt as MP3, only from tracks where the local analyses disagree. GetSongBPM and Cyanite work only with your own key. The desktop app keeps all of them off.
