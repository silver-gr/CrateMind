# Artist genre research

The Artists page's **Enrich** action researches musical genre through the configured server-side proxy. It uses Responses API `web_search`, rather than the old prompt-only DJ profile estimates. No extra package or search-provider account is required.

Configure it in Settings › «Ανάλυση» › «Μοντέλο AI» (desktop and web): endpoint, model, reasoning effort and API key. «Δοκιμή σύνδεσης» makes one `GET {endpoint}/models` (no tokens) with a 10-second timeout. The client speaks the OpenAI Responses API (`POST {endpoint}/responses`); the effort is sent as `reasoning.effort` and must come back in the answer, or, with «Χωρίς», is neither sent nor checked. No provider request follows a redirect (urllib would resend the key to the new host); the test reports one instead.

The values live in `llm-settings.json` in CrateMind's per-user data folder (the desktop app-data folder, `~/Library/Application Support/<app id>/` on macOS and `%APPDATA%\<app id>\` on Windows; for the web runner the dataset root, else the folder of its database), never inside a dataset generation, so backups and exchange bundles never contain the key. The file is written atomically and is user-only (0600 on macOS; on Windows the per-user profile folder's own permissions). It is not encrypted and uses no system keychain, so nothing ever prompts for a password; anyone who can use this user account, or an administrator of the computer, can read it. No route returns the key: Settings shows only that one is stored and its last four characters. Older desktop configs that held the values in `desktop-config.json` are moved to the file once, at the next start.

The web runner can still set them in `backend/.env`; a non-empty variable wins over the saved file, and Settings names the variable in use:

```dotenv
CRATEMIND_LLM1_BASE_URL=http://127.0.0.1:8317/v1
CRATEMIND_LLM1_API_KEY=<existing proxy key>
CRATEMIND_LLM1_MODEL=gpt-6-luna
CRATEMIND_LLM1_MODEL_EFFORT=max
```

## Workflow

1. Select artists with at least two present catalog tracks, excluding placeholders and human-confirmed entries. Previously generated estimates are eligible for this version of research.
2. Send one artist's name and up to three local track examples (title, artist credit, album, genre, label). Do not send local paths or audio.
3. Research primary sources such as artist sites and official label/Bandcamp pages. Use track examples to distinguish namesakes. MusicBrainz can help identify an artist, but missing or broad tags are not sufficient genre evidence.
4. Require a completed web-tool call, a completed structured response, the requested model/effort and evidence URLs present in the tool/citation output. This checks provenance of URLs; it does not independently prove every model interpretation of a page.
5. Stage a versioned finding in `ArtistReview.candidate_json`. Active genre/numeric fields remain intact. A failed artist remains retryable and completed findings survive later failures.
6. Show the proposed genre, Greek rationale and source links. Accepting a classified finding applies only genre-related fields and seals the artist. A manual outside-list correction remains possible and retains the research separately from the human choice.

**Allowed LLM labels:** Goa Trance, Psytrance, Prog-psy, Full-On, Morning Full-On, Night Full-On, Twilight, Darkpsy, Forest, Hi-Tech, Psycore, Zenonesque.

Psytrance joined on 2026-11-28 (findings had been calling general psytrance artists Full-On). The prompt chooses it when the sources say only psytrance or psychedelic trance, or the sound is general psytrance, and Full-On (or its morning and night kinds) only when the sources or the sound say full-on. It maps to the scene «psytrance (regular)», the track substyle `psytrance` and Full-On's rung on the recommender's style ladder (so artists that move from Full-On stay on that rung; against a Full-On track they now score as a near style, 6, where an exact match scored 8); a plain «Psytrance» file tag still gives a track no style. Each finding records the list it was made with (`"genre_list"` in its research envelope, `GENRE_LIST_VERSION`, now 2; a finding without it was made with the older list). `WORKFLOW_VERSION` did not change, since it decides which stored findings are shown.

Psydub was a label until 2026-11-28 and is now retired (`RETIRED_ARTIST_GENRES`): research returns a psydub artist as `outside_list` with `outside_genre` naming it, a Psydub secondary label in an answer is dropped, and the manual correction offers Psydub only when it is the artist's current genre. Stored Psydub values (confirmed genres, ready findings, secondary lists, track substyles) still load, show, search and score as before, and a ready Psydub finding stays confirmable.

The model returns `classified`, `outside_list` or `unresolved`. It must not force unrelated bass, ambient or other music into this list. Outside-list and unresolved findings cannot be accepted as an automatic genre; the user can review sources and choose manually.

Ready findings from this workflow are skipped by a repeat research click. «Νέα έρευνα για όλους» redoes every unconfirmed artist whose ready finding was not made by the configured model with today's genre list (another model, an older `genre_list` or none, no finding, an error); a failed new answer keeps the earlier finding and the end message says for how many. An ordinary run that finds nobody without a finding says so and how many artists «Νέα έρευνα για όλους» would take. Confirmed artists stay excluded even under forced research, and a confirmation made during an in-flight search wins over the arriving result. The older comparison endpoint remains compatible, but the page no longer presents a saved-versus-new comparison.

The reusable prompt, strict result schema and validation live in `backend/app/services/artist_genre_research.py`; the job orchestration is `backend/app/services/artist_intelligence.py`. No biographies, BPM/energy estimates, automatic file tagging or artist renaming are generated by this workflow.

## Luna result view

The shared web/Tauri Artists page displays only completed, versioned research whose model is exactly `gpt-6-luna`. Legacy model estimates and pending/error candidates get no research card. A rejected candidate is never resurfaced as a final result. Previously approved manual Luna research carries explicit provenance and retains its original human confirmation.

Every artist with two tracks or more is on the page under one state, «Προς επιβεβαίωση» or «Επιβεβαιωμένα», each pill with its count; an artist without a research card (no finding yet, an error, «Unknown Artist», or a genre confirmed before findings had sources) gets a plain card. Every artist route serves `confirmed` and `confirmed_genre` (a known genre in its canonical spelling, any other as stored), which the page and the Library panel show for a confirmed artist. A fourth pill, «1 κομμάτι», lists the artists with one track (`GET /artists?min_track_count=1&max_track_count=1`): never researched and never counted in the other pills. Each artist has one genre result, optional related genres, a confirmation action when needed, and collapsed rationale/source details. Old scene clusters, biographies and BPM/energy estimates are not part of this view. Corrections are revealed only on request. The Unknown Artist utility remains read-only and links to its tracks.
