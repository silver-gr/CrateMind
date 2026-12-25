# Search syntax

[Ελληνικά](SEARCH_SYNTAX.el.md) · **English**

The language of the search in «Αρχεία» (the Library), which crates and the ready filters («Έτοιμα φίλτρα») save as plain queries.

The Library search box accepts field filters plus free text, e.g.:

```
energy:7-10 darkness:5-8 role:bridge bpm:148-155 status:approved
substyle:hitech risky vocal:vocal
mandragora status:approved -retired
```

`playlist:12` selects the fixed track membership of imported crate 12 (its saved-search id).
Combine it with filters such as `playlist:12 energy:7+`; `-playlist:12` excludes its members.
An empty or deleted crate matches no tracks. The id must be a positive integer; a malformed id
matches no tracks, even when negated. This reads stored membership and never re-runs another query.

A negated filter keeps the tracks that have no value for it: `-retired`,
`-energy:9` and `-role:peak` include tracks with no taste values yet and tracks whose field is
empty, as `-bpm:` and `-key:` do.

Recency + transition tokens:

```
not_recent:30        not played in the last 30 days (or never)
played_recently:14   played within the last 14 days
never_played         play_count == 0
untagged             no taste values yet («Χωρίς χαρακτηρισμό»: no profile row)
no_energy            energy is empty (also with no profile yet); -no_energy: has an energy
needs_downbeat       CrateMind's own grid is guessing the first beat of the bar and you set no downbeat
dramatic             dramatic_transition_candidate flag set
can_cut_into / can_cut_out_of   cut-point flags
tolerance:huge       bpm_jump_tolerance contains "huge"
risky                «Ρίσκο για το floor» is on, or an old weirdness of 7 or more while the
                     switch was never set (status:retired and status:avoid are separate)
crowd:risky|ok       what the «Ρίσκο για το floor» switch stores (on / turned off)
vocal:none|samples|vocal   «Φωνή»: no voice, speech or samples, a sung or chanted voice
```

The flagship query — approved, dark, high-energy 150–160 bridge tracks, not
played recently:

```
status:approved darkness:7+ energy:7+ bpm:150-160 role:bridge not_recent:30
```

Energy and darkness are stored 1–10 and shown in five bands (1–2, 3–4, 5–6, 7–8, 9–10; a stored 0 reads in the
lowest), and melody in three (1–3, 4–6, 7–10), so a band is a range: `energy:7-8` is «ώθηση», `darkness:9+` is
«βαθύ σκοτάδι», `melody:0-3` is «υφή». The roles offered are `role:opener`, `role:bridge`, `role:reset` («ανάσα») and
`role:closer`. The DJ profile's ready filters are plain queries you can edit: «Πρωινά» `darkness:0-2 melody:7+`,
«Νυχτερινά» `darkness:5-8`, «Βαθιά νύχτα» `darkness:9+`, «Για άνοιγμα» `role:opener`, «Για κλείσιμο» `role:closer`,
«Κορύφωση» `energy:9+ OR role:peak`, «Αποσυρμένα για ξανά» `status:retired not_recent:180`.

Tokens of fields the editors no longer ask for still work on stored values: `tolerance:`, `dramatic`,
`can_cut_into`, `weirdness:`, `confidence:`, `intensity:`, `break:`, `transition:`, and the older roles
`role:peak`, `role:builder`, `role:afterhours`.

The word `risky` is the token above and no longer free text, as with `approved` or `dramatic`.

Recency tokens depend on logged plays: a track counts as played once it has been
audible on a deck for 30 seconds (see «Ιστορικό»), and `POST /tracks/{id}/play` logs one by hand.

Whole-number BPM ranges match the BPM as the Library shows it, rounded:
`bpm:140-145` keeps 139.6 and 145.02 (the «Φίλτρα» BPM slider writes such
ranges). Decimal bounds (`bpm:139.8-145.2`) stay exact.

`tempo:` is `bpm:` with a half-time tempo doubled: a BPM under 100 counts twice over, so a
144 BPM track tagged 72 is found by `tempo:140-144` (and not by `bpm:140-144`). Whole numbers
are rounded as the Library shows the BPM: `tempo:140-144` is 139.5 to under 144.5, and a single
`tempo:182` is 181.5 to under 182.5 (where `bpm:182` is exactly 182); `tempo:220+` is 219.5 and up
and `tempo:129-` under 129.5. «Κενά συλλογής» in the Library counts its tempo bands this way and writes these
tokens when you click a cell.

`substyle:` matches a track's substyle as the Library shows it: its own, or,
when it has none, the genre of its artist once you confirmed that genre in
«Καλλιτέχνες» (shown fainter in the «Υποείδος» column and as the field's
placeholder in the profile). Unconfirmed artist estimates and placeholder
credits such as «Unknown Artist» never count, and nothing is written to the
tracks, so they stay without a sub-genre until you rate them. With «Καθαρά ονόματα» on,
an artist is the artist folder the cleaning chose, so `substyle:`, the
`artist_*:` fields, «Καλλιτέχνες» and «Προτάσεις» (Flow Finder) follow those artists; a track
waiting for an answer, or with no artist, has none until it gets one. A track
in a collaboration EP's folder («A & B») counts for each of its artists on
«Καλλιτέχνες» and takes its default genre from the first one; «Είναι ένας
καλλιτέχνης» / «Είναι δύο καλλιτέχνες» in the track's «Γιατί αυτό το όνομα»
changes that for the folder, on the artist pages only.

`lufs:` filters by measured whole-track loudness (integrated LUFS, the
Library's «LUFS» column): `lufs:-10--8` (a range, either order), `lufs:-8+`
(−8 or louder), `lufs:-12-` (−12 or quieter), `lufs:-8` (the whole dB, −8.5
to −7.5). Unmeasured tracks never match, and a negated filter (`-lufs:-8+`)
keeps them. The analysis job («Ανάλυση · μόνο νέα») measures every track not
measured yet; Auto Gain measures a track on first play if the job has not. What Auto Gain, the limiter
and the Maximizer each do to the sound, and when to use which: [LOUDNESS_GUIDE.md](LOUDNESS_GUIDE.md).

`quality:` filters by the file-quality check («Ποιότητα», the Library column of
that name), which the analysis job makes once per file: is the file what it
claims to be?

```
quality:transcode    «Ύποπτο transcode»: the spectrum stops at a lossy encoder's wall far below
                     what the file claims (a "320 kbps" MP3, a WAV, AIFF or FLAC made from a smaller MP3)
quality:clipped      «Clipping»: many places where the audio sticks at full scale
quality:damaged      «Χαλασμένο»: the decoder reported errors, or the file gave no audio
quality:low          «Χαμηλή ποιότητα»: an honest but low bit rate (under 192 kbps), or a wall under 16 kHz
quality:ok           «OK»
quality:unknown      too little music to read (silence)
quality:suspect      any of transcode, clipped, damaged and low: the files to replace before a gig,
                     less the ones kept with «Αγνόησε» in «Λίστα αντικατάστασης»
quality:ignored      those kept files: suspect, but marked «Αγνόησε»
quality:unmeasured   not checked yet
quality:transcode,clipped   either one
```

Any other word matches nothing, and a negated filter (`-quality:ok`) keeps the
tracks not checked yet. `cutoff:` filters by the wall's frequency in kHz (the
«Αποκοπή» in the column's tooltip): `cutoff:16-` (16 kHz or lower), `cutoff:19.5+`,
`cutoff:15-17`, `cutoff:16` (the whole kHz, 15.5 to 16.5). A file with no wall
(a full-band file, or a master that only rolls off slowly) counts at its full
band, half its sample rate (22.05 kHz at 44.1 kHz), so `cutoff:19.5+` finds it
and `sort:-cutoff` puts it first. An unchecked, damaged or unreadable file never
matches, and `-cutoff:17-` keeps it. The check only reads the file;
replacing it is up to you.

`family:` filters by «Οικογένειες ήχου», the families of tracks that sound alike (timbre, groove and tempo) that the
analysis job («Ανάλυση · μόνο νέα») groups the library into after it measures each track's sound. The view
«Οικογένειες ήχου» in «Αρχεία» names each family and writes its number into the search when you open it:

```
family:3             the tracks of family 3
family:3,7           the tracks of family 3 or 7
-family:3            every track outside family 3
```

A family's number stays with it from one run to the next as far as the music allows: a run with a few new
tracks only places them, and a full regrouping gives each new family the old number it shares most tracks
with. A track the analysis has not measured belongs to no family, and a value that is not a number matches
nothing.

`names:` filters by what «Καθαρά ονόματα» (Settings, off by default) stored for a track at its last
names run:

```
names:look           «Για ματιά»: a cleaned name that rests on one source of evidence
names:open           «Για απόφαση»: a name that waits for your answer
names:none           «Χωρίς καλλιτέχνη»: no artist could be found
names:hand           your own correction
names:sure           every other cleaned name
names:changed        the cleaned name differs from the name shown with the switch off
names:new            «Άλλαξαν»: a later run changed the cleaned name and you have not looked yet
```

A track whose tags were never read has no stored name and matches none of them (`-names:sure` keeps
it), and any other value matches nothing. The tokens read the stored names, so they also work while
the switch is off. With the switch on, free text and `artist:` find a track by its cleaned artist and
title as well as by the spelling in its tags; with it off, search is unchanged. Server-side order
and `limit:N` still follow the stored tag values in both positions.

The words below read the catalogue of «Πηγές» (Sources), where your files meet the records of SoundCloud, Spotify and
YouTube; in a collection without one they match nothing. A track matches through its recording, the file together with
the service records linked to it:

```
local_playable     a local file that plays
missing_file       a local file whose recorded path is not available now
remote_only        known only from a music service: no local file is linked
soundcloud_like    in your SoundCloud Likes
spotify_like       in the Likes of one of your Spotify accounts
youtube_like       in your YouTube Likes; a song saved to your YouTube Music library
                   («Βιβλιοθήκη YouTube Music») is not a like
collections:5+     in 5 or more lists of «Πηγές» (collections:3: exactly 3)
```

The search box of «Πληρότητα & ανάκτηση» (Completeness & recovery) takes the same words.

`status:` takes a comma list: `status:approved,weapon` matches either status
(the therapy «Εγκεκριμένα» presets use it, because therapy shows a DJ weapon
as approved).

`key:` matches the key as the Library shows it (a key picked by hand, else the file tag, else the key two of
the analyses agree on: CrateMind's own, KeyNet's, djay's and Traktor's; see `docs/KEY_DETECTION.md`) and takes any notation (`8A`, `Am`, `1m`) or a comma
list: `key:8A,9A,7A,8B bpm:140-146` finds the tracks that mix with an 8A track
at that tempo. In a list, an item that is not a key is skipped; when none is a
key the filter matches nothing (negated: everything); a negated key filter
(`-key:8A,9A`) keeps tracks with no key.

`plays:` filters by play count, with the usual ranges: `plays:0` (never
played), `plays:1-3`, `plays:5+` (5 or more), `plays:5-` (at most 5).

`duration:` filters by track length (the Library's «Διάρκεια» column) and accepts
minutes (`duration:10m+`, `duration:5m-10m`, `duration:10m-`), hours (`duration:1h+`),
`mm:ss` / `h:mm:ss` (`duration:10:00+`), or seconds (`duration:600s+` / `duration:600+`).
Tracks without a duration never match positive filters and are kept by `-duration:…`.

OR: a bare, upper-case `OR` joins the term before it to the term after it;
every other pair of terms is AND. So `a b OR c d` means a AND (b OR c) AND d,
and `a OR b OR c` is one group.

```
energy:8-9 OR role:peak                  either one
status:approved energy:9 OR role:peak    approved, and energy 9 or peak role
key:8A OR key:9A bpm:140-145             (8A or 9A) at 140–145 BPM
mandragora OR "astrix"                   free text works in a group too
-status:retired OR energy:9              so does negation
```

A lower-case `or`, a quoted `"OR"`, and an `OR` at the start or the end
(or doubled) never join anything: the first two are free text, the others are
ignored.

Sorting and size: `sort:<field>` orders the result, `sort:-<field>` in reverse,
and `limit:N` keeps only the first N tracks in that order. Fields: `bpm`,
`key` (round the Camelot wheel, 1A, 1B, 2A … 12B, and low to high BPM within a
key), `energy` (and the other 1–10 axes: `darkness`, `melody`, `valence`, …),
`added`, `played` (last played), `plays`, `lufs`, `cutoff`, `duration`, `title`, `artist`. Tracks
without a value go last either way. Several `sort:` tokens sort by the first,
then the next (`sort:-energy sort:bpm`). Both tokens apply to the whole search
wherever they stand and never join an `OR`; an unknown field or a `limit:`
that is not a positive whole number is ignored.

```
role:peak sort:-plays limit:20     the 20 most played peak tracks
added:30 sort:-added               newest first
key:8A,9A,7A,8B sort:bpm           compatible keys, slowest first
```

A Memory Crate saves its query text, so it keeps its `sort:` and `limit:`:
its count, its track list and the crate bins in the Library hold at most N
tracks. The API pages inside the limit (`GET /api/tracks?q=…&offset=…` and the
`/tag` page's `after` cursor), so the reported total is never more than N.

Free text and quoting:

- Free text is accent- and case-insensitive and matches word prefixes:
  `μανος χατζιδ` finds «Μάνος Χατζιδάκις», `relax` finds «Relaxation».
- An excluded word (`-relax`) is exact: it removes «Relax One» but keeps
  «Relaxation Two».
- Only double quotes quote: `artist:"Μάνος Χατζιδάκις"`, `-"two words"`.
  A quoted word is always text: `"unknown"` finds the word, never the status
  `unknown`, and `"missing"` is no `missing` filter.
  Apostrophes are literal, so `Σ' αγαπώ` works as typed. Punctuation-only
  terms are ignored.
- String fields (`artist:`, `genre:`, …) are accent- and case-insensitive too.
- While you type a plain word, a list under the search offers matching artists
  and tracks: ↓/↑ choose, Enter or a click applies (an artist becomes
  `artist:"Name"`, a track `artist:"Name" "Title"`), Escape closes the list.
  Enter with nothing chosen searches exactly as typed.
- «Ρώτα τη συλλογή» (Ask the collection, DJ profile): a phrase of three plain
  words or more, or any text after a leading `?`, is also offered as the list's
  first row, «Κατάλαβα: …», read into these tokens without any model or request
  (`?dark forest 150+ never played` offers
  `darkness:5+ substyle:forest bpm:150+ never_played`). Words it does not know
  stay free text; a leftover word the search would read as a token is written
  in quotes. Enter on the row or a click runs it; plain Enter still searches
  the typed text.

Vocabularies, valence and folders:

```
valence:6-8              emotional valence (1–10), same ranges as energy
purpose:χαλάρωση         a vocabulary value (accents and case ignored)
purpose:"συναισθηματική έκφραση"   a multi-word value needs quotes
purpose:*                tracks with any value in that vocabulary
-purpose:*               tracks with no value in that vocabulary
folder:"C:/Music/Relax/" path contains this text; \ and / are the same
```

A vocabulary token uses the vocabulary's key, which the app never shows. The
suggested therapy vocabulary uses these keys:

```
purpose       Θεραπευτικός στόχος
mood          Διάθεση
voice         Φωνή
lyrics        Γλώσσα στίχων
instruments   Όργανα
phase         Φάση συνεδρίας
ages          Ηλικιακή ομάδα
tradition     Μουσική παράδοση
```

For a vocabulary you created yourself, click one of its values in the «Φίλτρα» tab
of the left panel: that value's token goes into the search box, and the
search chips show the vocabulary's Greek label. A value the vocabulary does
not have matches nothing. A key that is not a vocabulary
falls back to free text, so `-purpose:*` without a `purpose` vocabulary
matches every track. End a folder with `/` to stop `Relax` matching
`Relaxation`.
