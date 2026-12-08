[Ελληνικά](PRIVACY.md) · **English**

# Privacy

CrateMind runs on your computer. Your collection, ratings, sets, cues and settings stay in the app's data folder. There is no account, no advertising and no usage statistics, and the desktop app does not let its page load anything from the internet (fonts and images are inside the app).

## What leaves your computer, and when

**Update check, on Windows only.** About two minutes after each start, the app asks GitHub (`github.com/silver-gr/CrateMind`) whether a newer version exists, and if one does, it downloads it from there. GitHub sees your IP address, as with any download; nothing from your collection is sent. There is no setting that turns the check off.

**New-version check, on the Mac.** Once a day (the first time about a minute after the app opens) the app asks GitHub (`api.github.com/repos/silver-gr/CrateMind/releases/latest`) which version is the latest. The request has no content: GitHub sees your IP address and nothing from your collection or your computer. If a newer version exists, you see one notice with a link to its page; nothing is downloaded and nothing installs itself. The check is turned off in «Ρυθμίσεις» (Settings) › «Σύστημα» (System) › «Ενημερώσεις» (Updates) › «Έλεγχος για νέα έκδοση κάθε μέρα» (Check for a new version every day); with the switch off, a request is made only when you press «Έλεγχος τώρα» (Check now).

**Artist research, only when you start it.** The research sends to the AI provider you have set in «Ρυθμίσεις» › «Ανάλυση» (Analysis) › «Μοντέλο AI» (AI model) the artist's name, their other names and up to five of their tracks from your collection (title, artist, genre, album, label). The provider searches the web and keeps whatever its own terms provide for. «Δοκιμή σύνδεσης» (Test connection) on the same page sends one request, with the key, to the address written in the form, even if you have not saved it; it asks only for the list of models and sends nothing from your collection. With no provider set up and no test, nothing is sent. The API key stays only on your computer and goes only to the provider address you have written.

**Installation on Windows.** If Microsoft WebView2 is missing from the computer, the installer downloads it from Microsoft.

Nothing else leaves: no audio, no file paths, no ratings or history.

## Log files

The log files stay in the `logs` folder of the data folder and are not sent anywhere. If you attach them to a problem report, look at them first: they may contain file paths from your computer.

## The web runner (for developers)

When you run CrateMind from the source code (backend and Vite), there are additional optional BPM checks. ReccoBeats is on by default and receives a 30-second excerpt as MP3, only from tracks where the local analyses disagree. GetSongBPM and Cyanite work only with your own key. The desktop app keeps all of them off.
