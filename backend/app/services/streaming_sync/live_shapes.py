"""The shapes the live connections share: a track of a service as the cache stores it and as the matcher reads it, the
ids, the answers of the services, and every code with its Greek phrase.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` (slice L0; §n below is a section of it). Pure: no
database, no network, no password store, and no import of a module that has them, so any slice can import it.
"""
# What each later slice takes from here:
#   L1 store     Item, Link, remote_key, likes_key, new_conn, CONNECTION_STATES (and last_result, said there),
#                LIST_STATES, ENTRY_STATES (which count an entry falls in), REFUSALS["newer_file"]
#   L2 sign-in   new_conn, ATTEMPT_STATES, SIGN_IN_FAILURES, STATES["needs_attention"], outcome (its status 0 is
#                what live_http reports when no answer came)
#   L3 matcher   Item, Link, as_record, WHY_SURE, WHY_MAYBE. It gets the answers as {(item id, entity_id): "same" or
#                "different"}
#   L4 YouTube   all of it: remote_key, isrc and Item for what it stores, OUTCOMES and outcome for what comes back,
#                STATES, COMPARE, COUNTS, DECISIONS and REFUSALS for the routes
#   L5, L6, L8   the codes; the page keeps its own copy of the phrases, and its tests read this file as text, so every
#   page         code and its phrase stay together on one line, as plain literals
#   L7 Spotify   remote_key, isrc, Item, OUTCOMES and outcome
#
# A phrase may hold {service} (SERVICES), {name}, {done}, {total}, {n}, {time} («14:20») or {when} («22 Δεκ, 14:05»).
from __future__ import annotations

import re
import uuid
from collections.abc import Collection
from typing import NamedTuple, TypedDict

from .. import source_keys

# In the order the page lists them. The names and id prefixes are those of identity_library.PROVIDERS, which cannot be
# imported here (it opens databases); test_live_shapes compares the two.
SERVICES = {"youtube": "YouTube", "spotify": "Spotify"}


# --- Ids --------------------------------------------------------------------------------------------------------------

_KINDS = {"youtube": ("video", "playlist"), "spotify": ("track", "episode", "playlist")}
_REMOTE_ID = re.compile(r"[A-Za-z0-9_-]+")


def remote_key(service: str, kind: str, remote_id: str) -> str:
    """`youtube:video:<id>`, `spotify:track:<id>`, `spotify:episode:<id>`, `<service>:playlist:<id>`: the `key` of an
    item or a list, and the id the identity library gives the same track. Takes the service's bare id; anything else
    (empty, already qualified, a kind the service does not have) is a ValueError, never a key."""
    if kind not in _KINDS.get(service, ()) or not _REMOTE_ID.fullmatch(remote_id or ""):
        raise ValueError("not an id of this service")
    return f"{service}:{kind}:{remote_id}"


def likes_key(service: str) -> str:
    """The `key` of a service's Likes list: `youtube:likes`, `spotify:likes`."""
    if service not in SERVICES:
        raise ValueError("not a live service")
    return f"{service}:likes"


def new_conn() -> str:
    """`conn`, the id of one sign-in: a new one at every sign-in, also of the same account. The connection's row and
    its sign-in entry in the password store hold the same one, and every writer compares it before it writes."""
    return str(uuid.uuid4())


# --- A track of a service ---------------------------------------------------------------------------------------------

class Item(TypedDict):
    """One row of `items` (§3). None is "unknown" in every field but id, key, read_at and expires_at."""
    id: int                   # our own number; `list_items`, `links` and `answers` point to it
    key: str                  # remote_key(...)
    alt_key: str | None       # Spotify: the key of the playable copy of a relinked track
    title: str | None         # as the service writes it, never prepared
    artist: str | None        # only a performer the service names, or X for a channel «X - Topic»; never another channel
    uploader: str | None      # YouTube: the channel that uploaded the video, never the owner of the playlist
    album: str | None
    duration_ms: int | None   # milliseconds, here and in the routes; only as_record turns them into seconds
    isrc: str | None          # isrc(...)
    url: str | None
    music: int | None         # 1, 0, or None while unknown, which counts as music
    read_at: int              # UTC seconds, like the two below
    details_at: int | None    # when the length and the category were read (Spotify: read_at)
    expires_at: int           # the earlier of the two, plus 30 days


class Link(TypedDict):
    """One row of `links` (§3): the file the matcher chose for an item, at most one per item."""
    item_id: int              # Item["id"], not its key
    entity_id: str            # the file's record in the identity library, `local:<n>`
    sure: bool                # True is ✓ (a code of WHY_SURE), False is ? (a code of WHY_MAYBE)
    why: str
    delta: float | None       # seconds between the two lengths, None when one is unknown


_ISRC = re.compile(r"[A-Z]{2}[A-Z0-9]{3}[0-9]{7}")


def isrc(value) -> str | None:
    """An ISRC as the catalogue's `isrc_key` spells it (capitals, no hyphens), or None for any other shape."""
    text = re.sub(r"[^A-Z0-9]", "", value.upper()) if isinstance(value, str) else ""
    return text if _ISRC.fullmatch(text) else None


_LONG = re.compile(r"\bdj\s*(?:mix|set)\b", re.I)


def kind(title: str | None, duration_ms: int | None) -> str:
    """'long_form' from 20 minutes up or with «DJ mix» or «DJ set» in the title, else 'track': the catalogue's rule for
    files (identity_sync._local_item) and for imported records (readers._kind). The matcher takes only 'track'."""
    return "long_form" if (duration_ms or 0) >= 1200000 or _LONG.search(title or "") else "track"


_PREMIERE = re.compile(r"^\s*premiere\s*[:|]\s*", re.I)
_LABEL = re.compile(r"\s*\|\s*|\s+//\s*")


def _artist_and_title(text: str) -> bool:
    """«Artist - Title» as source_keys reads it, so «Title - X Remix» and «01 - Title» are none."""
    return len(source_keys.parse_title(text)["segments"]) >= 2


def prepared_title(title: str | None) -> str:
    """A YouTube title without a leading «PREMIERE:» or «PREMIERE |» and without a trailing «| label» or «// label»
    (§6), which source_keys cannot read. Each goes only when «Artist - Title» is what remains. A trailing part with a
    version word («| X Remix», «| Live») is no label and stays: without it another version would look like this one."""
    title = title or ""
    rest = _PREMIERE.sub("", title)
    head, *tail = _LABEL.split(rest, maxsplit=1)
    if tail and not source_keys.VERSION_RE.search(tail[0]) and _artist_and_title(head):
        return head.strip()
    return rest if _artist_and_title(rest) else title


def as_record(item: Item) -> dict:
    """An item as `auto_link.load` gives the catalogue's records, so source_keys reads both alike: '' for an unknown
    text, `dur` in seconds or None, `id` the item's key. This is the only place that turns milliseconds into seconds.
    `recording_id` and `live` are missing, because an item is no record of the catalogue.

    `title` is prepared for YouTube only; `kind` comes from the title as written. A list of words that tell versions
    apart beyond source_keys' own («slowed», «karaoke») must be looked for in item["title"], because the part that was
    taken off as a label may hold one. `artist` is empty unless the service or a «Topic» channel names the performer."""
    service, what, _ = item["key"].split(":", 2)
    title = item["title"] or ""
    return {
        "id": item["key"], "service": service, "title": prepared_title(title) if service == "youtube" else title,
        "artist": item["artist"] or "", "dur": item["duration_ms"] / 1000 if item["duration_ms"] else None,
        "kind": "episode" if what == "episode" else kind(title, item["duration_ms"]),
        "album": item["album"] or "", "isrc": item["isrc"] or "", "uploader": item["uploader"] or "",
        "file_name": "", "sc_pub_artist": ""}


# --- The state of a service's row (§2.1) ------------------------------------------------------------------------------

class State(NamedTuple):
    lead: str                 # stands before the reason's phrase; alone when the state has no reasons
    reasons: dict[str, str]   # `reason` of /status -> its phrase
    button: str


# The first state that applies is shown, in this order.
STATES = {
    "disconnecting": State("", {
        "working": "Αποσυνδέεται…",   # without a button
        "not_removed": "Τα στοιχεία σβήστηκαν, αλλά ο κωδικός της σύνδεσης δεν αφαιρέθηκε.",
    }, "Δοκίμασε ξανά"),
    "running": State("", {   # the reasons are also the `phase` of a run
        "lists": "Ενημέρωση λιστών… {done} από {total}",
        "compare": "Σύγκριση με τη συλλογή σου…",
    }, "Διακοπή"),
    "not_connected": State("Δεν έχει συνδεθεί.", {}, "Σύνδεση…"),
    "needs_attention": State("Χρειάζεται κάτι από εσένα:", {
        "signed_out": "η σύνδεση έληξε",
        "bad_client": "το Client ID ή το secret δεν γίνεται δεκτό",
        "api_off": "το YouTube Data API δεν είναι ενεργό",
        "no_scope": "λείπει η άδεια ανάγνωσης",
        "no_channel": "ο λογαριασμός δεν έχει κανάλι YouTube",
        "store_unavailable": "ο χώρος κωδικών του υπολογιστή δεν είναι διαθέσιμος",
    }, "Δες τι χρειάζεται…"),
    "paused": State("Αποθηκεύτηκαν {done} από {total} λίστες.", {   # paused or stopped
        "quota": "Το σημερινό όριο του {service} τελείωσε· συνέχισε μετά τις {time}.",
        "slow_down": "Το {service} ζήτησε παύση έως τις {time}.",
        "stopped": "Η ενημέρωση σταμάτησε.",   # also a quota or slow_down whose time has passed
        "offline": "Δεν υπάρχει σύνδεση στο internet.",
        "down": "Το {service} δεν απαντά τώρα.",
        "unknown": "Ήρθε μια απάντηση που δεν αναγνωρίζεται.",
    }, "Συνέχεια"),
    "ready": State("Συνδεδεμένο ως ‹{name}›", {   # without «ως ‹…›» once the name has expired
        "never": "δεν έχει γίνει ενημέρωση ακόμη",
        "done": "ενημερώθηκε {when}",
        "expired": "οι λίστες έληξαν μετά από 30 ημέρες και σβήστηκαν",
    }, "Ενημέρωση…"),
}

# Where a phrase above does not fit a service, its own: looked for here first, by service and reason.
FOR_SERVICE = {
    "spotify": {
        "bad_client": "το Client ID δεν γίνεται δεκτό",   # it has no secret
        "no_scope": "λείπει η άδεια ανάγνωσης ή ο λογαριασμός δεν έχει προστεθεί στην εφαρμογή σου (User Management)",
        "quota": "Το όριο του {service} τελείωσε· συνέχισε μετά τις {when}.",   # no day's quota: its end may be another day
        "slow_down": "Το {service} ζήτησε παύση έως τις {when}.",   # as above
    },
}

# After the reason of `ready`, from SIGN_IN_WARNING days before `sign_in_ends_at` (Spotify: 180 days after the sign-in).
# {n} is the days left, rounded up; `last_day` stands for 1. A sign-in whose time has passed is `signed_out`.
SIGN_IN_WARNING = 14
SIGN_IN_ENDS = {
    "days": "η σύνδεση λήγει σε {n} ημέρες",
    "last_day": "η σύνδεση λήγει σε λιγότερο από μία ημέρα",
}

# `connections.state`. `connections.reason` is a reason of STATES: signed_out or no_scope with `signed_out`; bad_client,
# api_off or no_channel with `setup`; working or not_removed with `disconnecting`; store_unavailable with any, because
# a store that could not be looked at signs nobody out; else empty.
# `connections.last_result` is `running`, or how the last pull ended: a reason of `paused`, `done` or `expired`; empty
# before the first one (`never`).
CONNECTION_STATES = ("pending", "connected", "signed_out", "setup", "disconnecting")


# --- What a service answered (§5) -------------------------------------------------------------------------------------

class Outcome(NamedTuple):
    service: str                             # '' is both
    status: tuple[int, ...] | range | None   # 0 is no answer at all, None any status
    said: str                                # the reason in the body; '' whatever it says
    on_list: bool | None                     # only for a call about one list (True) or any other (False); None both
    name: str                                # what happens, below
    reason: str                              # what the user is told: a reason of STATES, or `unreadable` of LIST_STATES


# sign_in     needs attention: connections.state `signed_out`. A 401 counts after one refresh of the token
# setup       needs attention: connections.state `setup`. Also YouTube's channels.list without an item (no_channel)
# one_list    the list is `unreadable`, the run goes on
# quota       stop; pause until midnight in Los Angeles (Spotify: Retry-After, without one an hour)
# slow_down   wait, at most three times a run, then pause 10 minutes and stop
# down        repeat after 1 and 3 s, then stop
# unknown     start that list again once, then stop. Also a bad page token and a page of another shape
OUTCOMES = (
    Outcome("youtube", (403,), "insufficientPermissions", None, "sign_in", "no_scope"),
    Outcome("youtube", (403,), "accessNotConfigured", None, "setup", "api_off"),
    Outcome("youtube", (403,), "SERVICE_DISABLED", None, "setup", "api_off"),
    Outcome("youtube", (401,), "youtubeSignupRequired", None, "setup", "no_channel"),
    Outcome("youtube", (403,), "authenticatedUserNotChannel", None, "setup", "no_channel"),
    Outcome("youtube", (403,), "authenticatedUserAccountClosed", None, "sign_in", "signed_out"),
    Outcome("youtube", (403,), "authenticatedUserAccountSuspended", None, "sign_in", "signed_out"),
    Outcome("youtube", (403,), "playlistItemsNotAccessible", None, "one_list", "unreadable"),
    Outcome("youtube", (404,), "playlistNotFound", None, "one_list", "unreadable"),
    Outcome("youtube", (403,), "quotaExceeded", None, "quota", "quota"),
    Outcome("spotify", (429,), "QUOTA_EXCEEDED", None, "quota", "quota"),
    Outcome("youtube", (403,), "rateLimitExceeded", None, "slow_down", "slow_down"),
    Outcome("youtube", (403,), "RATE_LIMIT_EXCEEDED", None, "slow_down", "slow_down"),
    Outcome("youtube", (403,), "userRateLimitExceeded", None, "slow_down", "slow_down"),
    Outcome("", (0,), "offline", None, "down", "offline"),   # live_http's own word for "this computer has no network"
    Outcome("", (401,), "", None, "sign_in", "signed_out"),
    Outcome("spotify", (403,), "", False, "sign_in", "no_scope"),
    Outcome("spotify", (403, 404), "", True, "one_list", "unreadable"),
    Outcome("", (429,), "", None, "slow_down", "slow_down"),
    Outcome("", (0, *range(500, 600)), "", None, "down", "down"),
    Outcome("", None, "", None, "unknown", "unknown"),
)


def outcome(service: str, status: int, said: Collection[str] = (), on_list: bool = False) -> Outcome:
    """The row of OUTCOMES for an answer that is not a good page. `said` holds every reason the body names (Google
    writes one in `errors` and one in `details`). A reason we know decides whatever the status is, the first in the
    table's order; only without one does the status."""
    rows = [row for row in OUTCOMES if row.service in (service, "")]
    known = [row for row in rows if row.said and row.said in said]
    return known[0] if known else next(
        row for row in rows if not row.said and (row.status is None or status in row.status) and row.on_list in (None, on_list))


# --- The other codes, each with its phrase ('' where the page says nothing) -------------------------------------------

# `state` of GET /connect/{attempt} (§2.2, §7).
ATTEMPT_STATES = {
    "waiting": "Συνέχισε στον browser σου…",
    "checking": "Η σύνδεση συνεχίζεται…",
    "other_account": "Αυτός είναι άλλος λογαριασμός. Τα στοιχεία του προηγούμενου και οι απαντήσεις σου θα σβηστούν από εδώ.",
    "done": "",
    "cancelled": "Η σύνδεση ακυρώθηκε. Δεν αποθηκεύτηκε τίποτα.",
    "expired": "Πέρασε ο χρόνος χωρίς απάντηση.",
    "failed": "",   # its `code` says why
}

# `code` of a failed attempt (§4, §8): one of these, any reason of `needs_attention`, or `offline`, `down` or `unknown`
# of `paused`. `unknown` covers an `error` in the callback other than access_denied, and invalid_grant.
SIGN_IN_FAILURES = {
    "save_refused": "Ο χώρος κωδικών του υπολογιστή δεν επέτρεψε την αποθήκευση, οπότε η σύνδεση δεν έγινε.",
    "no_refresh_token": "Δεν δόθηκε μόνιμη σύνδεση. Αφαίρεσε το CrateMind από τις συνδεδεμένες εφαρμογές και δοκίμασε ξανά.",
    "port_taken": "Ένα άλλο πρόγραμμα εμποδίζει τη σύνδεση. Κλείσε το ή κάνε επανεκκίνηση του υπολογιστή και δοκίμασε ξανά.",
}

# `lists.state` (§3): never read, read, or refused by the service.
LIST_STATES = {
    "new": "Χωρίς ενημέρωση ακόμη",
    "ok": "",
    "unreadable": "Δεν είναι διαθέσιμη",
}

# The counts of a list (§7). The first four are also the values of `filter`, and the middle three the `group` of a row.
COUNTS = {
    "total": "Όλα",
    "have": "Έχω αρχείο",
    "maybe": "Ίσως",
    "not_found": "Δεν βρέθηκε",
    "unavailable": "{n} δεν είναι διαθέσιμα",
    "not_tracks": "{n} επεισόδια ή τοπικά αρχεία του Spotify",
    "not_music": "{n} Likes δεν είναι μουσική",
}

# `list_items.state` (§3) -> the count it falls in. Only `ok` is compared with the library.
ENTRY_STATES = {"ok": "total", "private": "unavailable", "deleted": "unavailable", "empty": "unavailable",
                "unplayable": "unavailable", "local": "not_tracks", "episode": "not_tracks"}

# `links.why` for ✓ (§2.3, §6 C).
WHY_SURE = {
    "same_track": "Ίδιος καλλιτέχνης, τίτλος και διάρκεια.",
    "confirmed": "Το επιβεβαίωσες εσύ.",   # his «Ναι» here, or a link he made by hand in the catalogue
    "imported": "Από κομμάτι που έχεις εισαγάγει.",   # through an imported record: the same id, or the same song (a fold)
}

# `links.why` for ? (§2.3, §6 C and D).
WHY_MAYBE = {
    "other_length": "άλλη διάρκεια",   # more than 2 and at most 5 s apart
    "length_unknown": "άγνωστη διάρκεια",
    "other_version": "ίσως άλλη εκδοχή",   # the rule `version`, or a failed version check
    "title_matches": "ταιριάζει μόνο ο τίτλος",   # title_unknown_artist, title_supported (never source_keys' title_only)
    "channel_name": "ταιριάζει το όνομα του καναλιού",
    "similar_title": "παρόμοιος τίτλος",   # fuzzy, and same_words when nobody names the artist
    "two_files": "ταιριάζουν δύο αρχεία",   # ✓ for files of two different recordings
}

# `decision` of POST /answers (§7). `answers.decision` keeps the first two; `clear` removes the answer.
DECISIONS = {
    "same": "Ναι, το ίδιο",
    "different": "Όχι",
    "clear": "Αναίρεση",
}

# `compare` of the routes (§7).
COMPARE = {
    "ready": "",
    "running": "Σύγκριση με τη συλλογή σου…",
    "other_library": "Σύγκριση με τη συλλογή σου…",   # the last one was made with another library file
    "no_library": "Για τη σύγκριση χρειάζονται οι «Πηγές»· πάτησε «Ενεργοποίηση» εκεί.",
}

# `code` of a refused request (§3, §6, §7) -> HTTP status and phrase.
REFUSALS = {
    "busy": (409, "Τρέχει ήδη μια ενημέρωση."),
    "paused": (409, "Η ενημέρωση είναι σε παύση έως τις {time}."),   # with the date when it ends another day
    "not_connected": (409, "Δεν έχει συνδεθεί."),
    "incomplete": (422, "Συμπλήρωσε όλα τα πεδία και σημείωσε ότι συμφωνείς."),   # of POST /connect, or no usable body
    "nothing_chosen": (422, "Διάλεξε τι θα ενημερωθεί: Likes, λίστες ή και τα δύο."),
    "list_gone": (404, "Αυτή η λίστα δεν υπάρχει πια εδώ."),
    "item_gone": (404, "Αυτό το κομμάτι δεν υπάρχει πια στη λίστα."),
    "file_gone": (404, "Αυτό το αρχείο δεν υπάρχει πια στη συλλογή σου."),
    "store_unavailable": (409, "Η απάντηση δεν αποθηκεύτηκε: ο χώρος κωδικών του υπολογιστή δεν είναι διαθέσιμος."),
    "newer_file": (409, "Απαιτείται ενημέρωση του CrateMind"),
    "failed": (500, "Η ενέργεια σταμάτησε από σφάλμα. Δοκίμασε ξανά."),   # any unexpected exception
}
