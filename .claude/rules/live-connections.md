---
paths:
  - "backend/app/services/streaming_sync/live_shapes.py"
  - "backend/app/services/streaming_sync/live_store.py"
  - "backend/app/services/streaming_sync/live_http.py"
  - "backend/app/services/streaming_sync/keychain.py"
  - "backend/app/services/streaming_sync/loopback.py"
  - "backend/app/services/streaming_sync/oauth.py"
  - "backend/app/services/streaming_sync/live_match.py"
  - "backend/app/services/streaming_sync/live_pull.py"
  - "backend/app/services/streaming_sync/youtube.py"
  - "backend/app/services/streaming_sync/spotify.py"
  - "backend/app/services/streaming_sync/live_run.py"
  - "backend/app/services/streaming_sync/live_view.py"
  - "backend/app/api/streaming_live.py"
  - "backend/app/services/library_stamp.py"
  - "backend/tests/live_service.py"
  - "backend/tests/test_live_shapes.py"
  - "backend/tests/test_live_store.py"
  - "backend/tests/test_live_http.py"
  - "backend/tests/test_live_keychain.py"
  - "backend/tests/test_live_loopback.py"
  - "backend/tests/test_live_oauth.py"
  - "backend/tests/test_live_match.py"
  - "backend/tests/test_live_youtube.py"
  - "backend/tests/test_live_spotify.py"
  - "backend/tests/test_live_routes.py"
  - "backend/tests/test_live_races.py"
  - "backend/tests/test_live_isolation.py"
  - "frontend/src/pages/LiveLists.tsx"
  - "frontend/src/lib/liveLists.ts"
  - "frontend/src/components/collections/ConnectDialog.tsx"
  - "frontend/src/components/collections/LiveServiceRow.tsx"
  - "frontend/tests/liveLists.test.tsx"
---

# Live connections: pull and compare

The owner, 2026-12-22: "go ahead and work ... in connections, but for starters we want to pull from connections and compare, you can worry about pushing much much later". The app signs in to YouTube and Spotify with **his own** developer app, reads his playlists and Likes, and shows which entries he already has as files. Desktop app only. Plan, reviewed twice: `.omc/plans/2026-12-22-connections-pull-and-compare.md` (git-ignored; §n below); its slices are L0 to L8, and this file has L0 to L4 and L7 (the backend for both services) and L5 (the page and its dialogs, for both services). Not in it: his answers and the track card (L6).

**Out, and nothing here prepares for it:** publishing a list, sending a Like, scheduled or background pulls, a second account per service, a "what changed" report, live data on any page but the two of plan §2.

## What must hold

- **What a service answered lives in one file, for 30 days:** `<llm_config.data_dir()>/cache/streaming.sqlite`, per user, beside the dataset generations and never inside one, so no backup, export, exchange archive or restore of CrateMind carries it. Only `live_store.py` opens it. It never enters `catalog.sqlite`, `identity.sqlite`, a preference, an AI prompt, a log or an error. `test_live_isolation.py` plants one word in everything a service or a sign-in can hold and looks for it everywhere else; a new reader of live data extends that test.
- **No module outside the live set imports one of it.** The set is `live_*`, `youtube`, `spotify`, `oauth`, `keychain`, `loopback` and `api/streaming_live`. The exceptions are listed exactly in the test: `app_factory` (`live_run`, the routes) and the packaged app's self-test (`keychain`).
- **Tokens:** the access token only in memory; the refresh token, Google's secret and `conn` in the system's password store; never in the cache, a log, an answer or a `repr`.
- **No real answer of a service** in a test, a fixture, a log or an AI tool, and no call to one from a test: a guard in `tests/conftest.py` fails any test that reaches a service or the real password store. Fakes: `Wire` (`test_live_http.py`), `Vault` (`test_live_keychain.py`), `YouTube`, `Spotify` and `App` (`tests/live_service.py`), all from the public reference pages of §12. `test_live_isolation.py` uses both services in every manner; a third would join its `SERVICES`.
- **The identity library is only read**, through `identity_library.connect` (`mode=ro`), in one transaction under a short admission (`live_run.library()`). Nothing holds an admission across a request to a service.

## The parts

- **Shapes (L0, `live_shapes.py`):** pure; the stored item, the record the matcher reads (`as_record`, the only place where milliseconds become seconds), service-qualified ids, `OUTCOMES`, and every code with its Greek phrase on one line (the page's tests read the file as text). Codes leave the backend; the page has the words. **A phrase that does not fit one service has its own in `FOR_SERVICE`,** by service and reason, which a page looks in first (Spotify has no secret, and its pause may end another day, so it says {when} and not {time}). `SIGN_IN_ENDS` is what the ready sentence adds from `SIGN_IN_WARNING` (14) days before `sign_in_ends_at`. `incomplete` (422) is a missing field or tick of `POST /connect`, or a body that is no usable object.
- **Store (L1, `live_store.py`):** one connection, one lock, short transactions; after `close()` a late answer has nowhere to be written (`Closed`). Every writer checks `conn` and the state inside its own transaction, so a disconnect or another account always wins. Readers use the views `visible_lists` and `visible_entries` alone: they hide an expired row before any sweep has removed it. A sweep runs at the opening, at the start and the end of a pull (`pulling()`) and from one timer, at most an hour ahead. Only corruption that `quick_check` confirms lets the file go; busy, permission and disk errors touch nothing, and a newer file is refused (`newer_file`). `answers_wait()` names the services whose answers have outlived their items, so that the password store is asked for no other.
- **Sign-in (L2, `oauth.py`, `loopback.py`, `keychain.py`, `live_http.py`):** Authorization Code with PKCE and a single-use listener on 127.0.0.1. `connections.remote_user` is `oauth.remote_user(service, id)` and nothing else (a second spelling of it stood in the store until L4). **An ended sign-in (`invalid_grant`) keeps Google's secret** (coordinator, 2026-12-22, instead of the plan's "the sign-in entry goes"): Google shows a secret once, and a project in Testing ends every sign-in after 7 days. Only the refresh token goes, the entry stays with an empty one, which is never sent; a new sign-in with the same client id uses the stored secret, another client id never does, and a disconnect removes everything. `has_secret()` answers from memory and never asks the password store: it turns false when the entry was looked for and was not there. Spotify's sign-in ends 180 days after it began, however often it is renewed.
- **Matcher (L3, `live_match.py`):** pure; the measured rules of `source_keys` and `auto_link`, stricter where a wrong ✓ was reproduced. A YouTube channel is no performer, so its name gives «Ίσως» at most.
- **The stamp (`library_stamp.identity_stamp`):** path, inode, `data_version`, the number of the watching connection and one of the process. `library_stamp()` moves with every write of the catalogue and can repeat after its watcher reopens; this one does neither. None, a restart or a reopened watcher mean "compare again". The first two parts alone say whether it is still the same file. It is stored as JSON, so compare lists.

## One pull (L4 and L7: `live_pull.py`, `youtube.py`, `spotify.py`)

- `Pull` is what every service has alike; a service gives a `Reader` (`account`, `likes`, `playlists`, `entries`, `details`; `units`, `spacing`, `details_at_once`, `likes_list`) registered in `live_run.READERS`, which also decides what `/status` lists and what can be connected. YouTube: `channels.list`, `playlists.list`, `playlistItems.list`, `videos.list`, 50 a page, one unit each, all GET. The order is account, every page of what he ticked, the lists that need it, then what is left of the lengths.
- **There is no state of a run.** A list is read when `seen_mark` differs from `read_mark`, when it is 20 days old or when it was refused; an item's details when they are missing or older than a list that holds it. Each list is saved in one transaction after its last page with **the run's start** as `read_at` (with "now", the details fetched between the pages would look older than the list and be paid for again).
- **Lengths go out in fifties while lists are read,** and one more question goes out when he stops a run or it ends on an answer nobody understands, so completed lists have their lengths and are compared. Never while the app closes, nor after a quota.
- **An answer is believed only when it is whole.** A missing field, a page of another shape or a cursor that comes twice is `Odd`: that list starts once more, then the pull ends as `unknown` and the old rows stay. No list where there were some, or an empty list that had more than 10 entries, is asked for again; only two empty answers are believed. A missing `items` counts as empty only beside `totalResults: 0`. Nothing is removed unless the account is the stored one.
- **`OUTCOMES` decides,** by the reason in the body and never by the status alone. Waits: 1 and 3 s when nothing answers; `Retry-After`, or 10, 30 and 60 s, three times in a whole run, for "slow down", then a pause of 10 minutes; a wait over 60 s is a pause at once. A 401 counts after one renewal of the token.
- **Units (YouTube alone):** each request, repeats and the account check of a sign-in included, takes its unit first, committed. `quotaExceeded` fills the day the unit was taken from; the pause ends with that day, which may already be over.
- **YouTube's fields:** the uploader is `videoOwnerChannelTitle` (`channelTitle` is the playlist's owner); «X - Topic» makes X the `artist`; «Private video» and «Deleted video» without an uploader mark the entry, not an item; `P0D`, no length and an id that `videos.list` leaves out are an unknown length; the description only decides `music` and is not stored.
- **Spotify's calls (§8):** `/me`, `/me/playlists` and `/me/tracks` (50 a page), `/playlists/{id}/items` (100, `additional_types=track,episode`). `spacing` 1: a second from one request to the next, by a monotonic clock that a test gives itself; the app's tests set it to 0. An entry carries everything, so there are no details and `details_at` is `read_at`. A playlist's mark is its `snapshot_id` as the enumeration gave it, before the read, so an edit made meanwhile shows at the next pull; the Likes' is total, first id and first date, one request with `limit=1`.
- **Spotify's pages end with `next: null`,** never with a short or an empty page. A page without the field `next`, one that names an address outside `https://api.spotify.com/v1/`, or one that comes twice is `Odd`, and nothing goes there.
- **Spotify's entries:** `item`, else the deprecated `track` (the only name the Likes have). `null`, or an id that is null, is `empty`; a local file is `local` without an item; an episode is `spotify:episode:…`; `is_playable: false` is `unplayable`. All keep their place and none is compared. Where `linked_from` appears its id is the `key` and the playable copy's the `alt_key`. The ISRC is stored only in the shape of one.
- **`market` is never sent to Spotify.** With it a playable copy takes the place of a track, and since February 2026 nothing promises to say of which, so the entry could lose the id by which the imported library knows it, and that path does most of the matching. The price: `is_playable` may be missing, and a track he cannot play there counts like any other.
- **Spotify's refusals:** 403 on a `/me` call, the Likes included, is about the whole permission (`no_scope`); 403 or 404 on a playlist is about that one, and 404 is what Spotify's own playlists give. `QUOTA_EXCEEDED` is a pause until `Retry-After`, an hour without one, and is never waited for inside a run. Its limits are not published, so nothing is counted (`units=0` in the log).

## Runs, launch and shutdown (`live_run.py`)

- `launch()` and `close()` are called by the lifespan of the desktop profile only; readers use `current()`. The cache file is made at the first sign-in, so whoever never connects gets none (`store()` gives None until then).
- **One run at a time over both services,** a pull with its comparison or a comparison alone, each on its own daemon thread `live-run` with its own stop event; a stop names a run's id, so a late click stops no newer one. A second pull is `busy`; a comparison alone gives way to a pull, which waits for its end. A disconnect needs no turn. What he stops is the reading: what was read is still compared.
- `last_result`, the counts and the pause are written **before** the comparison, because each change raises `revision` and makes a comparison old. `connections.reason` is emptied when a pull starts, so a password store that was not there is simply asked again.
- **The comparison** starts by itself when `/status`, `/lists` or `/items` finds that the stamp or the revision moved. It publishes only if both still hold, tries three times, and then leaves it to the next reader. One that failed, or that he stopped, is not started again over the very same input (`_given_up`), or the page's poll would start it every two seconds: it waits for a change of the lists, his answers or the library, or for the next pull, and until then the old marks stand («—» without any).
- **At launch** a `running` pull reads as stopped, and a `pending` or `disconnecting` row is cleaned up on a thread. Where the file cannot be opened the app opens without it and the next request tries again. After a corrupt file was made again, `forget_orphans()` removes the password entries of services that have no row.
- **Shutdown:** a request on its way is not waited for (20 s), its answer finds a closed store; a snapshot of the library is, up to 1.5 s, because bootstrap leaves with an error while an admission is held.
- Each pull writes one line to stderr, counts only: `CrateMind live pull: service=youtube lists=12 units=31 outcome=done`.

## The routes (`api/streaming_live.py`, `live_view.py`)

- Mounted in the desktop branch alone; `/api/capabilities` has `live_connections`; the parity inventory lists them in `DESKTOP_ONLY_ROUTES` (required on `desktop-core`, refused on `web`). GET and POST only. Connect, pull and disconnect answer 202 at once and the page asks `/status`: the Mac web view drops a request after about 60 s.
- **`RuntimeBoundary` leaves the prefix out** (`app_factory.OWN_ADMISSION`), so «Διακοπή» and «Αποσύνδεση» work during an activation. While one runs, `/lists` and `/items` answer `running` with None for the three numbers.
- **Bodies and queries are plain values checked by hand** (16 KB at most): a typed model lets a 422 repeat a pasted secret. `_Route` turns every exception, a dependency's included, into `{detail, code}` and logs its type alone. A route added here takes no Pydantic body and no typed query.
- The state of a service is the first of `STATES` that applies (`live_view._state`). `until` is only there while a pause lasts; a pause that has passed reads `stopped`. A sign-in whose `sign_in_ends_at` has passed reads `signed_out` before any request has met it, and `next_wake` names that instant while it is ahead. The refusal `paused` gives the hour, and the date too when the pause ends another day («23 Δεκ, 10:00», `streaming_live._when`).
- **The three numbers are None, never 0,** without a comparison for this very library file. On top of the last comparison every read asks today's catalogue whether the file is still a current one and applies his answers.
- «Όλα» of a service counts each track once and leaves out what is not available; a Like that is no music counts there only when a playlist has it too, and in `not_music` otherwise.

## The page (L5: `pages/LiveLists.tsx`, `lib/liveLists.ts`, `components/collections/{LiveServiceRow,ConnectDialog}.tsx`)

- **`/live`, «Ζωντανές λίστες»,** second sub-item of «Πηγές» (caption «Ζωντανές», `LiveSignal`), shown only for `live_connections === true` and then also without an identity library (`LIVE_ROUTES` in `lib/capabilities.tsx`), so a connection can always be removed. The owner wants it without "453 complicated screens": **a filter, column, badge, tooltip or setting beyond plan §2 is a defect.** It looks and works like [«Πού το έχω»](where-places.md): one row per service, one table per service, one list with four filters.
- **The words are copies** of the phrases in `live_shapes.py` (`STATES`, `FOR_SERVICE` first, `SIGN_IN_ENDS`, `ATTEMPT_STATES`, …); `tests/liveLists.test.tsx` reads that file block by block and compares, so a phrase changes on both sides. The page's own words are `attentionHelp` (what to do about a reason), the steps in `SETUP` (`ConnectDialog.tsx`, from plan §11) and the disconnect's. `SPOTIFY_REDIRECT` is compared with `oauth.py` and `loopback.py`.
- **What is asked, and when** (`useLiveStatus`, `useLiveTable`, `useLiveItems`): `/status` every 2 s only while something moves (a run, a comparison, a disconnect), each time after the last answer; again at `next_wake`, on window focus and on `visibilitychange`. The table and the list follow a stamp of the status: they are read at a run's start, when its lists are counted, when it compares and at its end, never at each list. An answer without its comparison is asked for again after 2 s. **Every timer waits an hour at most and then looks at the clock** (`wakeAt`): a `setTimeout` of 30 days fires at once. One deadline wakes the page once, so one that is already past cannot make it ask in a loop.
- **Never a made-up zero:** `verified…` refuses an answer whose three numbers do not add up to `total`; null is «—»; a list without `read_at` shows its state's words and opens nothing. A late answer to an older question is dropped (`useVerifiedRead`). `head` and `counts` stay while another page of the same list and words is read; `items` belong to the present question only.
- **The address** has the list or the service, the filter and the page (`replace`); a list opens with a `Link`, so Back returns to the table. The search words and «Εμφάνιση» live in the component. Scroll comes back on Back, on Forward and by the list's own back link (`scrolls`, by the router's location key; the table's key travels in the location's state). Nothing goes into `libraryListCache`, browser storage or a preference (a test reads the four sources).
- **The row's button** is the state's: a plain pull for «Συνέχεια», the dialog's last step for «Ενημέρωση…» and for a password store that was not there (it is only asked again), the form for the rest. It is off while its request is out, while `until` is in the future, and after a stop until the run changes. «⋯» is there only for a connection; its «Στοιχεία σύνδεσης…» is off while that service's lists are read, because the backend refuses it.
- **The connect dialog** is one dialog of three steps for both services. A sign-in that ends without a connection returns to the form with its values and the reason at its end. While it waits only «Άκυρο» closes it. The secret stays in the component until it closes and goes out in one request. After `done` it asks `/status` itself for the ticks of the last time. The service's own words («Desktop app», «Enable») stay as their pages have them.
- **For L6:** the comment `ANSWERS` in `ItemRow` marks where «Ναι, το ίδιο», «Όχι» and «Αναίρεση» go; until `POST /answers` exists there is no button.
- **Whole pixels** ([whole-pixels](whole-pixels.md)): texts and links fill their box, the segments have fixed widths (83, 126, 92 and 133 px) and stand 4 px apart, so they wrap into rows of 32 px; under 720 px of content (`@container/live`) a list's numbers are one line under its name. The header and the pager carry the two fixes of «Πού το έχω». **Measured** in WebKit at 1x on 2026-12-22 (a kit built from the current `webkit_shot.swift`, animations off, every element but SVG insides; a made-up 400-track library in the desktop profile with a made-up YouTube, Spotify and password store, ports 8047 and 5207) at 1440×900, 1441×901, 2300×1300, 2301×1301, 1099×781 and 701×663, and the wrapped filters at 540×663 and 541×664: over the real routes the row before a sign-in, both services' tables, a pull held on its way, the Likes, «Ίσως», «Όλα από το Spotify» and «Εμφάνιση»; through stand-ins for the answers every other state, the longest names and reasons, a list without a comparison, unread, unreadable and gone, a newer file, every step of the connect dialog and the disconnect for both services, and the open «⋯» menu. 236 runs, 37,752 boxes, none fractional but the close button's screen-reader text. An open tooltip and a toast were not measured. Not seen in the Mac app.

## Tests and known limits

- `test_live_youtube.py` and `test_live_spotify.py` run `Pull` alone with a fake clock and waits; `test_live_routes.py`, `test_live_races.py` and `test_live_isolation.py` run the desktop app over the made-up service. `conftest.py` ends the live connections of each test and joins their threads by name. The races test puts a crash on each side of each write of the three kinds of sign-in.
- Only the owner's first real sign-in can show: how Google spells "API not enabled", whether a playlist's `etag` moves on a swap or on every answer, how many Likes come back, how right the marks are on real titles (§10); for Spotify, whether `account_id` always comes, whether `linked_from` or `is_playable` appear without a `market`, how long a real `Retry-After` is, and what an account gets that is not in the app's User Management (the pages do not say; 403 is expected, so the phrase of `no_scope` names both).
- An entry that a pull has added and not yet compared counts as «Δεν βρέθηκε» until that pull's own comparison, a few seconds after its last list; `compare` says `running` meanwhile.
