"""Track search: field-filter mini-syntax + SQLite FTS5 free text.

Examples:
    energy:7-9 darkness:6-10 role:peak bpm:148-155 status:approved
    substyle:hitech weirdness:7+ confidence:4+
    mandragora status:approved -retired
    energy:8-9 OR role:peak key:8A,9A bpm:140-146 sort:-plays limit:50
"""
from __future__ import annotations

import re
import threading
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import (
    Integer,
    and_,
    case,
    cast,
    false,
    func,
    literal,
    literal_column,
    or_,
    table,
    text,
    tuple_,
)
from sqlmodel import Session, select

from ..models import ArtistProfile, PlaylistTrack, Tag, Track, TrackBeatgrid, TrackDJProfile, TrackDownbeat, TrackTag
from . import beatgrid_detect, facets, names_show, taste_profile
from .artist_intelligence import confirmed_substyles
from .canonical_library import search_ids
from .musical_key import to_camelot
from .query_grammar import Token, tokenize
from .sql_ids import ids_in
from .text_fold import fold_text

# numeric fields and where they live
_PROFILE_NUM = {
    "energy", "intensity", "darkness", "melody", "weirdness", "mixability",
    "confidence", "chaos_level", "tempo_bridge_score", "valence",
}
_TRACK_NUM = {"bpm", "tempo", "year", "rating", "lufs", "plays", "duration"}

# field alias -> (model, column, match_kind)
_STR_FIELDS: dict[str, tuple[str, str, str]] = {
    "role": ("profile", "set_role", "contains"),
    "transition": ("profile", "transition_role", "contains"),
    "substyle": ("profile", "psy_substyle", "contains"),
    "groove": ("profile", "groove_type", "contains"),
    "break": ("profile", "breakdown_profile", "contains"),
    "drop": ("profile", "drop_profile", "contains"),
    "bassline": ("profile", "bassline_type", "contains"),
    "lead": ("profile", "lead_character", "contains"),
    "festival": ("profile", "festival_time", "contains"),
    "crowd": ("profile", "crowd_risk", "contains"),
    "vocal": ("profile", "vocal_density", "contains"),
    "tolerance": ("profile", "bpm_jump_tolerance", "contains"),
    "status": ("profile", "personal_status", "exact"),
    "genre": ("track", "genre", "contains"),
    "artist": ("track", "artist", "contains"),
    "label": ("track", "label", "contains"),
    "album": ("track", "album", "contains"),
    "artist_scene": ("artist", "scene_cluster", "contains"),
    "artist_subgenre": ("artist", "primary_subgenre", "contains"),
    "artist_confidence": ("artist", "confidence_label", "exact"),
    "artist_review": ("artist", "needs_review", "review"),
}

# bare boolean tokens
_STATUS_VALUES = set(taste_profile.STATUS_VALUES)


def _parse_numeric(col: Any, raw: str):
    """Return a SQLAlchemy criterion for a numeric filter spec."""
    raw = raw.strip()
    try:  # a half-typed spec (`bpm:+`, `lufs:-+`) matches nothing instead of failing the search
        if raw.endswith("+"):
            return col >= float(raw[:-1])
        if raw.endswith("-") and raw[:-1].removeprefix("-").replace(".", "", 1).isdigit():
            return col <= float(raw[:-1])
        m = re.match(r"^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$", raw)
        if m:
            # Either order: `lufs:-8--10` reads naturally from the loud end.
            return col.between(*sorted((float(m.group(1)), float(m.group(2)))))
        return col == float(raw)
    except ValueError:
        return None


def _parse_duration_seconds(raw: str) -> float | None:
    """Parse a duration spec (`10m`, `1.5h`, `600s`, `600`, `10:00`, `1:05:00`) into seconds."""
    s = raw.strip().lower()
    if not s:
        return None
    if m := re.fullmatch(r"(\d+):(\d{2}):(\d{2})", s):
        hh, mm, ss = map(int, m.groups())
        return float(hh * 3600 + mm * 60 + ss) if mm < 60 and ss < 60 else None
    if m := re.fullmatch(r"(\d+):(\d{2})", s):
        mm, ss = map(int, m.groups())
        return float(mm * 60 + ss) if ss < 60 else None
    if m := re.fullmatch(r"(\d+(?:\.\d+)?)h", s):
        return float(m.group(1)) * 3600
    if m := re.fullmatch(r"(\d+(?:\.\d+)?)m", s):
        return float(m.group(1)) * 60
    if m := re.fullmatch(r"(\d+(?:\.\d+)?)s?", s):
        return float(m.group(1))
    return None


def _parse_duration(col: Any, raw: str):
    """Return a SQLAlchemy criterion for a duration filter spec."""
    raw = raw.strip()
    if raw.endswith("+"):
        val = _parse_duration_seconds(raw[:-1])
        return col >= val if val is not None else None
    if raw.endswith("-"):
        val = _parse_duration_seconds(raw[:-1])
        return col <= val if val is not None else None
    if "-" in raw:
        parts = raw.split("-")
        if len(parts) != 2:
            return None
        lo, hi = _parse_duration_seconds(parts[0]), _parse_duration_seconds(parts[1])
        if lo is None or hi is None:
            return None
        return col.between(*sorted((lo, hi)))
    val = _parse_duration_seconds(raw)
    return and_(col >= val - 0.5, col < val + 0.5) if val is not None else None


def _date_criterion(field: str, value: str):
    """UTC dates: N/Nd days, age range N-M days, or inclusive YYYY-MM-DD..YYYY-MM-DD.

    added is catalog import time; created is the stored filesystem birth/ctime.
    Invalid ranges match nothing rather than silently broadening a search.
    """
    from sqlalchemy import false
    col = Track.imported_at if field == "added" else Track.created_time
    now = datetime.now(UTC)
    try:
        if re.fullmatch(r"\d+d?", value):
            days = int(value.rstrip("d"))
            start, end = now - timedelta(days=days), now
            inclusive = True
        elif re.fullmatch(r"\d+-\d+d?", value):
            low, high = map(int, value.rstrip("d").split("-"))
            if low > high:
                return false()
            start, end = now - timedelta(days=high), now - timedelta(days=low)
            inclusive = True
        else:
            dates = value.split("..")
            if len(dates) == 1:
                dates *= 2
            if len(dates) != 2 or not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) for d in dates):
                return false()
            start, last = (datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=UTC) for d in dates)
            if start > last:
                return false()
            end = last + timedelta(days=1)
            inclusive = False
    except (ValueError, OverflowError):
        return false()
    if field == "created":
        start, end = start.timestamp(), end.timestamp()
    return col.is_not(None) & (col >= start) & ((col <= end) if inclusive else (col < end))


_LOCAL_TOKENS = {"remote_only", "local_playable", "missing_file", "soundcloud_like", "spotify_like", "youtube_like"}


def _negate(crit, neg: bool):
    # A NULL criterion (no profile row, or a NULL field) counts as "not X".
    return ~func.coalesce(crit, False) if neg else crit


# --- field:value compilers -------------------------------------------------
# Each takes (session, field, val) and returns a criterion, or None to skip the
# token entirely (invalid value). The caller applies negation.

def _compile_date(session: Session, field: str, val: str):
    return _date_criterion(field, val)


def _compile_profile_num(session: Session, field: str, val: str):
    return _parse_numeric(getattr(TrackDJProfile, field), val)


def _bpm_col():
    """The BPM as the Library shows it."""
    return func.cratemind_bpm(
        Track.bpm, Track.bpm_analyzed, Track.bpm_consensus, Track.bpm_consensus_sources,
        Track.artist, Track.title, Track.bpm_grid,
    )


def _key_col():
    """The resolved key as the Library shows it, as a Camelot code (or NULL)."""
    return func.cratemind_key(
        Track.key_text, Track.key_djay, Track.key_analyzed, Track.key_analyzed_confidence, Track.key_analyzed_method,
        Track.key_traktor, Track.key_manual, Track.key_keynet,
    )


def _compile_track_num(session: Session, field: str, val: str):
    if field == "plays":
        return _parse_numeric(Track.play_count, val)
    if field == "bpm":
        col = _bpm_col()
        whole = re.fullmatch(r"(\d+)-(\d+)", val.strip())
        if whole:
            # Whole-number bounds match the BPM as the Library shows it (rounded),
            # so `bpm:140-145` keeps 139.6 and 145.02; either order, like decimals.
            lo, hi = sorted(map(int, whole.groups()))
            crit = and_(col >= lo - 0.5, col < hi + 0.5)
        else:
            crit = _parse_numeric(col, val)
        # An unavailable BPM never matches a positive filter; negation includes
        # it, like negating a key filter, rather than dropping SQL NULL rows.
        return func.coalesce(crit, False) if crit is not None else None
    if field == "tempo":
        # The BPM in the psy octave: doubled under 100 (a 72 BPM tag of a 144 track is 144), as «Κενά συλλογής» bins
        # it (collection_gaps.fold_tempo). Whole numbers are rounded as the Library shows them: `tempo:140-144` is
        # [139.5, 144.5), `tempo:182` [181.5, 182.5) (unlike `bpm:182`, which is exact), `tempo:220+` 219.5 and up,
        # `tempo:129-` under 129.5; decimals stay exact.
        from .collection_gaps import FOLD_BELOW

        col = _bpm_col()
        tempo = case((col < FOLD_BELOW, col * 2), else_=col)
        spec = val.strip()
        whole = re.fullmatch(r"(\d+)-(\d+)", spec)
        if whole:
            lo, hi = sorted(map(int, whole.groups()))
            crit = and_(tempo >= lo - 0.5, tempo < hi + 0.5)
        elif re.fullmatch(r"\d+\+", spec):
            crit = tempo >= int(spec[:-1]) - 0.5
        elif re.fullmatch(r"\d+-", spec):
            crit = tempo < int(spec[:-1]) + 0.5
        elif re.fullmatch(r"\d+", spec):
            crit = and_(tempo >= int(spec) - 0.5, tempo < int(spec) + 0.5)
        else:
            crit = _parse_numeric(tempo, spec)
        return func.coalesce(crit, False) if crit is not None else None
    if field == "lufs":
        single = re.fullmatch(r"-?\d+", val.strip())
        # One whole number is that whole dB (`lufs:-8` keeps -8.4 and -7.6); ranges and +/- as for every field.
        crit = (and_(Track.loudness_lufs >= int(single.group()) - 0.5, Track.loudness_lufs < int(single.group()) + 0.5)
                if single else _parse_numeric(Track.loudness_lufs, val))
        # An unmeasured track never matches a positive filter and is kept by a negated one, like bpm.
        return func.coalesce(crit, False) if crit is not None else None
    if field == "duration":
        crit = _parse_duration(Track.duration, val)
        # Tracks without a duration never match a positive filter and are kept by a negated one, like bpm/lufs.
        return func.coalesce(crit, False) if crit is not None else None
    return _parse_numeric(getattr(Track, field), val)


def _compile_str(session: Session, field: str, val: str):
    model, col_name, kind = _STR_FIELDS[field]
    col_model = (
        TrackDJProfile if model == "profile"
        else ArtistProfile if model == "artist"
        else Track
    )
    col = getattr(col_model, col_name)
    if kind == "exact":
        # `status:approved,weapon` matches either value (the grammar has no OR).
        values = [v for v in val.split(",") if v]
        crit = col.in_(values) if len(values) > 1 else col == val
    elif kind == "review":
        truthy = val.lower() in {"1", "true", "yes", "needs_review", "review"}
        crit = col == truthy
        if not truthy:
            # ArtistProfile is LEFT-joined; tracks with no profile
            # have NULL needs_review. Count them as "not needing
            # review" instead of silently dropping them.
            crit = crit | col.is_(None)
    else:
        crit = func.instr(func.cratemind_fold(col), fold_text(val)) > 0
    if field == "substyle":
        # As the Library shows it: the track's own substyle, else its confirmed artist's genre.
        by_artist = confirmed_substyles(session)
        matching = [name for name, substyle in by_artist.items() if fold_text(val) in fold_text(substyle)]
        crit = case((func.coalesce(col, "") != "", crit),
                    (ids_in(Track.artist_normalized, by_artist), ids_in(Track.artist_normalized, matching)),
                    else_=crit)
    if field in {"artist", "album"}:
        crit = crit | ids_in(Track.id, search_ids([val], field=field, session=session))
    if field == "artist":
        # «Καθαρά ονόματα» on: the shown artist matches too; the stored spelling still does.
        shown = names_show.artist_criterion(session, val)
        if shown is not None:
            crit = crit | shown
    return crit


def _compile_key(session: Session, field: str, val: str):
    # `key:8A,9A` matches any of the keys; a list item that is not a key is skipped, and with none the filter matches nothing.
    codes = [code for part in val.split(",") if (code := to_camelot(part))]
    if not codes:
        return false()
    # COALESCE makes negation include tracks with absent or unknown keys.
    return func.coalesce(_key_col(), "").in_(codes)


def _compile_names(session: Session, field: str, val: str):
    """`names:sure|look|open|none|hand|changed|new` («Καθαρά ονόματα»); any other value matches nothing."""
    return names_show.search_criterion(val)


# `quality:` (services/audio_quality.py): one verdict, a comma list of them, `suspect` (any verdict that asks for a
# better copy, less the files the owner chose to keep, «Αγνόησε» in «Λίστα αντικατάστασης»), `ignored` (those kept
# files) or `unmeasured`. An unknown word matches nothing. A plain verdict names every file with it, kept or not.
_QUALITY_SUSPECT = ("transcode", "clipped", "damaged", "low")
_QUALITY_VALUES = {"ok", "unknown", *_QUALITY_SUSPECT}


def _compile_quality(session: Session, field: str, val: str):
    verdicts: set[str] = set()
    suspect = unmeasured = ignored = False
    for word in (part.strip().lower() for part in val.split(",")):
        if word == "suspect":
            suspect = True
        elif word == "unmeasured":
            unmeasured = True
        elif word == "ignored":
            ignored = True
        elif word in _QUALITY_VALUES:
            verdicts.add(word)
    crits = []
    if verdicts:
        # COALESCE: a negated filter (`-quality:transcode`) keeps the tracks not measured yet.
        crits.append(func.coalesce(Track.quality, "").in_(sorted(verdicts)))
    if suspect:
        crits.append(and_(func.coalesce(Track.quality, "").in_(_QUALITY_SUSPECT), Track.quality_ignored_at.is_(None)))
    if ignored:
        crits.append(and_(func.coalesce(Track.quality, "").in_(_QUALITY_SUSPECT), Track.quality_ignored_at.is_not(None)))
    if unmeasured:
        crits.append(Track.quality_measured_at.is_(None))
    return or_(*crits) if crits else false()


def _bandwidth_hz():
    """The measured bandwidth in Hz: the wall, else, for a file measured with no wall (a full-band file, a slow
    roll-off), half its sample rate. NULL for an unmeasured, damaged or unreadable (unknown) file."""
    return case((Track.quality_cutoff_hz.is_not(None), Track.quality_cutoff_hz),
                (Track.quality.in_(("ok", "clipped", "low", "transcode")), Track.sample_rate / 2.0), else_=None)


def _compile_cutoff(session: Session, field: str, val: str):
    """`cutoff:` the measured bandwidth in kHz: `cutoff:16-` (16 kHz or less), `cutoff:19.5+`, `cutoff:15-17`, or one
    whole number for that whole kHz (`cutoff:16` keeps 15.5 to 16.5). A file with no wall reads at its full band (half
    its sample rate); unmeasured, damaged and unknown tracks never match a positive filter."""
    khz = _bandwidth_hz() / 1000.0
    single = re.fullmatch(r"\d+", val.strip())
    crit = and_(khz >= int(val) - 0.5, khz < int(val) + 0.5) if single else _parse_numeric(khz, val)
    return func.coalesce(crit, False) if crit is not None else None


def _compile_family(session: Session, field: str, val: str):
    """`family:3` or `family:3,7` («Οικογένειες ήχου»): the tracks the last clustering put in those families
    (services/sound_families.py). A list item that is not a whole number is skipped; with none it matches nothing."""
    from ..models import TrackSound
    from . import sound_features
    from .sound_families import METHOD

    parts = [part.strip() for part in val.split(",")]
    numbers = [int(part) for part in parts if part.isascii() and part.isdigit() and 0 < len(part) <= 6]
    if not numbers:
        return false()
    return Track.id.in_(select(TrackSound.track_id).where(
        TrackSound.family.in_(numbers), TrackSound.family_method == METHOD,
        TrackSound.method == sound_features.METHOD, TrackSound.vector.is_not(None)))


def _compile_recency(session: Session, field: str, val: str):
    try:
        days = int(val)
    except ValueError:
        return None
    cutoff = datetime.now(UTC) - timedelta(days=days)
    if field == "not_recent":
        # never played OR last play older than N days
        return (Track.last_played_at.is_(None)) | (Track.last_played_at < cutoff)
    return (Track.last_played_at.is_not(None)) & (Track.last_played_at >= cutoff)


def _compile_folder(session: Session, field: str, val: str):
    """Folded substring of the path, with backslashes as slashes on both sides."""
    path = func.cratemind_fold(func.replace(Track.absolute_path, "\\", "/"))
    return func.instr(path, fold_text(val.replace("\\", "/"))) > 0


def _playlist_id(val: str) -> int | None:
    # SQLite ids are signed 64-bit integers. Bound before converting untrusted query text.
    if not val.isascii() or not val.isdigit() or len(val) > 19:
        return None
    value = int(val)
    return value if 0 < value <= 2**63 - 1 else None


def _compile_playlist(session: Session, field: str, val: str):
    search_id = _playlist_id(val)
    if search_id is None:
        return false()
    return Track.id.in_(select(PlaylistTrack.track_id).where(PlaylistTrack.search_id == search_id))


def _compile_facet(session: Session, facet, val: str):
    """`key:*` = has any value of the vocabulary; `key:value` = folded value match."""
    if val == "*":
        prefix = f"{facet.key}:"  # a value is category AND name prefix, as everywhere else
        return Track.id.in_(
            select(TrackTag.track_id).join(Tag, Tag.id == TrackTag.tag_id)
            .where(Tag.category == facet.key, func.substr(Tag.name, 1, len(prefix)) == prefix)
        )
    ids = facets.value_ids(session, facet, fold_text(val))
    return Track.id.in_(select(TrackTag.track_id).where(TrackTag.tag_id.in_(ids))) if ids else false()


def _field_compilers() -> dict[str, Any]:
    table: dict[str, Any] = {"added": _compile_date, "created": _compile_date}
    table.update(dict.fromkeys(_PROFILE_NUM, _compile_profile_num))
    table.update(dict.fromkeys(_TRACK_NUM, _compile_track_num))
    table.update(dict.fromkeys(_STR_FIELDS, _compile_str))
    table["key"] = _compile_key
    table["folder"] = _compile_folder
    table["playlist"] = _compile_playlist
    table["names"] = _compile_names
    table["quality"] = _compile_quality
    table["cutoff"] = _compile_cutoff
    table["family"] = _compile_family
    table.update({"not_recent": _compile_recency, "played_recently": _compile_recency})
    return table


_FIELD_COMPILERS = _field_compilers()


# --- bare tokens -----------------------------------------------------------
# Each takes neg and returns the final (already negated) criterion, or None
# when the token should fall through to free text.

def _flag(crit):
    return lambda neg: _negate(crit, neg)


def _needs_downbeat():
    """«Χρειάζεται downbeat»: the grid the beatgrid route serves is CrateMind's own, its bar line is a guess
    (a stored `downbeat_confidence` under BAR_LINE_SURE; a row with no score never matches) and the user set no
    downbeat. The served row is chosen as `api/djay.py get_track_beatgrid` chooses it: a confident own grid, unless
    it is from before beat lists and djay has a flexible grid. `bpm > 0` is the frontend's `buildBeatGrid` check.
    Two subqueries over track_beatgrids and one over track_downbeats; no JSON and no structure is read."""
    grid = TrackBeatgrid
    djay_flexible = select(grid.track_id).where(
        grid.source == "djay", grid.edited == False, grid.anchor_s.is_not(None), grid.straight == False)  # noqa: E712
    guessed = select(grid.track_id).where(
        grid.source == beatgrid_detect.SOURCE, grid.anchor_s.is_not(None), grid.bpm > 0,
        grid.confidence >= beatgrid_detect.MIN_CONFIDENCE, grid.downbeat_confidence < beatgrid_detect.BAR_LINE_SURE,
        or_(grid.source_version >= beatgrid_detect.LISTS_SINCE, grid.track_id.not_in(djay_flexible)))
    return and_(Track.id.in_(guessed), Track.id.not_in(select(TrackDownbeat.track_id)))


_BARE_TOKENS: dict[str, Any] = {
    "untagged": lambda neg: None if neg else TrackDJProfile.track_id.is_(None),
    "weapons": _flag(TrackDJProfile.personal_status == "weapon"),
    "approved": _flag(TrackDJProfile.personal_status == "approved"),
    "missing": lambda neg: Track.missing == (not neg),
    "never_played": lambda neg: Track.play_count != 0 if neg else Track.play_count == 0,
    # Energy is empty, including a track with no profile row (the outer join gives NULL); `-energy:1-10` would drop those.
    "no_energy": lambda neg: TrackDJProfile.energy.is_not(None) if neg else TrackDJProfile.energy.is_(None),
    "dramatic": _flag(TrackDJProfile.dramatic_transition_candidate == True),  # noqa: E712
    "dramatic_transition_candidate": _flag(TrackDJProfile.dramatic_transition_candidate == True),  # noqa: E712
    "can_cut_into": _flag(TrackDJProfile.can_cut_into == True),  # noqa: E712
    "can_cut_out_of": _flag(TrackDJProfile.can_cut_out_of == True),  # noqa: E712
    # «Ρίσκο για το floor»: the switch, or an old weirdness while the switch was never set. Not retired or avoid.
    "risky": _flag(taste_profile.risky_criterion()),
    # The /tag queue «Χρειάζονται downbeat»: the same tracks whose «Mix» row says «Χρειάζεται downbeat».
    "needs_downbeat": _flag(_needs_downbeat()),
}
_BARE_TOKENS.update({s: _flag(TrackDJProfile.personal_status == s) for s in _STATUS_VALUES if s not in _BARE_TOKENS})


def _fts(expr: str, name: str):
    """Rowids matching an FTS5 expression. No bound ids; each MATCH gets its own
    bind name (two `:q` binds in one statement collide)."""
    return select(literal_column("rowid")).select_from(table("track_search")).where(
        text(f"track_search MATCH :{name}").bindparams(**{name: expr})
    )


def _fts_terms(terms: list[str]) -> list[tuple[str, str]]:
    """(raw, folded-and-quoted) pairs; punctuation-only terms are dropped."""
    out = []
    for raw in terms:
        if any(char.isalnum() for char in raw):
            out.append((raw, fold_text(raw).replace('"', '""')))
    return out


def _free_text(session: Session, free_terms: list[str], exclude_terms: list[str], name: str = "fts") -> list:
    """Criteria for free text; `name` keeps each statement's FTS binds apart."""
    criteria = []
    # The index is folded, so both inclusions and exclusions are folded too.
    include = _fts_terms(free_terms)
    if include:
        expr = " ".join(f'"{t}"*' for _raw, t in include)  # prefix match
        raw_terms = [raw for raw, _t in include]
        criteria.append(
            Track.id.in_(_fts(expr, f"{name}_include"))
            | ids_in(Track.id, search_ids(raw_terms, session=session))
        )

    exclude = _fts_terms(exclude_terms)
    if exclude:
        expr = " OR ".join(f'"{t}"' for _raw, t in exclude)  # exact
        # FTS only: the identity lookup matches substrings, which would make
        # `-relax` also drop «Relaxation Two».
        criteria.append(~Track.id.in_(_fts(expr, f"{name}_exclude")))

    return criteria


def _token_criterion(session: Session, tok: Token, free_terms: list[str], exclude_terms: list[str]):
    """The token's criterion, negation applied; None when the token is skipped
    or was added to `free_terms` / `exclude_terms` instead."""
    neg = tok.neg
    body = f"{tok.field}:{tok.value}" if tok.field else tok.value
    if tok.field is None and not tok.quoted and tok.value.lower() == "playlist:":
        return false()  # The grammar represents a missing, unquoted value as a bare token.

    # A quoted word is always text: `"unknown"` (a track pick's title, «Ρώτα τη συλλογή»'s leftover word) is no status.
    if (body in _LOCAL_TOKENS and not tok.quoted) or body.startswith("collections:"):
        from .library_completeness import local_search_ids
        return _negate(ids_in(Track.id, local_search_ids(session, body)), neg)

    if tok.field:
        field, val = tok.field.lower(), tok.value
        if field == "playlist" and _playlist_id(val) is None:
            return false()  # A malformed id must never turn a crate into a whole-library selection.
        compile_field = _FIELD_COMPILERS.get(field)
        if compile_field is None:
            facet = facets.get_by_key(session, field)
            if facet is None:
                # unknown field:value -> treat as free text
                (exclude_terms if neg else free_terms).append(val)
                return None
            return _negate(_compile_facet(session, facet, val), neg)
        crit = compile_field(session, field, val)
        return None if crit is None else _negate(crit, neg)

    compile_bare = None if tok.quoted else _BARE_TOKENS.get(tok.value.lower())
    crit = compile_bare(neg) if compile_bare else None
    if crit is None:
        (exclude_terms if neg else free_terms).append(tok.value)
    return crit


def _is_or(tok: Token) -> bool:
    return tok.value == "OR" and not (tok.neg or tok.field or tok.quoted)


def _groups(tokens: list[Token]) -> list[list[Token]]:
    """OR joins a term to the next one and everything else is AND, so
    `a b OR c d` is a AND (b OR c) AND d. A dangling OR is ignored."""
    groups: list[list[Token]] = []
    join = False
    for tok in tokens:
        if _is_or(tok):
            join = bool(groups)
        elif join:
            groups[-1].append(tok)
            join = False
        else:
            groups.append([tok])
    return groups


def _key_order(key):
    """Camelot wheel order: 1A, 1B, 2A, … 12B."""
    number = cast(func.substr(key, 1, func.length(key) - 1), Integer)
    return number * 2 + case((func.substr(key, -1) == "B", 1), else_=0)


def _folded(col):
    """Text sorted accent- and case-insensitively, with an empty value as missing."""
    return func.nullif(func.cratemind_fold(col), "")


# sort:<field> -> the expressions it orders by (the first one takes the direction)
_SORT_FIELDS: dict[str, Any] = {
    "bpm": lambda: [_bpm_col()],
    # Within a key, tempos run low to high, as in the Library's «Key» column.
    "key": lambda: [_key_order(_key_col()), _bpm_col()],
    "added": lambda: [Track.imported_at],
    "played": lambda: [Track.last_played_at],
    "plays": lambda: [Track.play_count],
    "lufs": lambda: [Track.loudness_lufs],
    "cutoff": lambda: [_bandwidth_hz()],
    "duration": lambda: [Track.duration],
    "title": lambda: [_folded(func.coalesce(func.nullif(Track.title, ""), Track.file_name))],
    "artist": lambda: [_folded(Track.artist)],
    **{f: (lambda f=f: [getattr(TrackDJProfile, f)]) for f in _PROFILE_NUM},
}


def _directives(tokens: list[Token]) -> tuple[list[tuple[Any, bool]], int | None, list[Token]]:
    """Pull out `sort:` and `limit:` wherever they stand: ([(expr, descending)], limit, other tokens).
    An unknown sort field or a limit that is not a positive whole number is ignored."""
    order: list[tuple[Any, bool]] = []
    limit = None
    rest = []
    for tok in tokens:
        field = (tok.field or "").lower()
        if field == "sort":
            name = tok.value.lower()
            exprs = _SORT_FIELDS.get(name.lstrip("-"))
            if exprs:
                first, *more = exprs()
                order += [(first, tok.neg or name.startswith("-"))] + [(e, False) for e in more]
        elif field == "limit":
            if tok.value.isdecimal() and 0 < int(tok.value) <= 10**9:
                limit = int(tok.value)
        else:
            rest.append(tok)
    return order, limit, rest


def _order_keys(order: list[tuple[Any, bool]]) -> list[tuple[Any, bool]]:
    """(expr, descending) pairs: missing values last in either direction, then QUEUE_ORDER."""
    keys = []
    for expr, desc in order:
        keys += [(expr.is_(None), False), (expr, desc)]
    return keys + [(expr, False) for expr in QUEUE_ORDER]


def _order_by(order: list[tuple[Any, bool]]):
    return [expr.desc() if desc else expr for expr, desc in _order_keys(order)] if order else list(QUEUE_ORDER)


def _base():
    return select(Track).join(
        TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True
    ).join(
        ArtistProfile, ArtistProfile.normalized_name == Track.artist_normalized, isouter=True
    )


def _query(session: Session, query: str):
    """(filtered SELECT without order or paging, `sort:` order, `limit:`).
    With `limit:N` the SELECT keeps only the first N matches in that order."""
    order, limit, tokens = _directives(tokenize(query))
    stmt = _base()
    free_terms: list[str] = []
    exclude_terms: list[str] = []
    for n, group in enumerate(_groups(tokens)):
        if len(group) == 1:
            crit = _token_criterion(session, group[0], free_terms, exclude_terms)
            if crit is not None:
                stmt = stmt.where(crit)
            continue
        alternatives = []
        for m, tok in enumerate(group):
            free: list[str] = []
            exclude: list[str] = []
            crit = _token_criterion(session, tok, free, exclude)
            alternatives += [crit] if crit is not None else _free_text(session, free, exclude, f"fts_or_{n}_{m}")
        if alternatives:
            stmt = stmt.where(or_(*alternatives))
    stmt = stmt.where(*_free_text(session, free_terms, exclude_terms))

    if limit:
        top = stmt.with_only_columns(Track.id).order_by(*_order_by(order)).limit(limit).correlate(None)
        stmt = _base().where(Track.id.in_(top))
    return stmt, order, limit


def _build_query(session: Session, query: str):
    """Build the filtered SELECT (no order/paging; `limit:N` already applied)."""
    return _query(session, query)[0]


# Listing order shared by search and the plain track list. `id` makes it total,
# so a (artist, title, id) position is a stable keyset cursor.
QUEUE_ORDER = (func.coalesce(Track.artist, ""), func.coalesce(Track.title, ""), Track.id)


def after_position(cursor: tuple[str, str, int]):
    """Rows strictly after a cursor position (SQLite row values). The cursor is
    a position, so it works even when that track no longer matches the query."""
    return tuple_(*QUEUE_ORDER) > tuple_(*cursor)


def _after_sorted(session: Session, keys: list[tuple[Any, bool]], track_id: int):
    """Rows strictly after a track's position in a `sort:` order (mixed directions,
    so no row values): its first differing key lies beyond the track's value."""
    row = session.execute(_base().with_only_columns(*(e for e, _d in keys)).where(Track.id == track_id)).one()
    values = [literal(value, expr.type) for (expr, _d), value in zip(keys, row)]  # binds, so NULL compares as NULL
    beyond = []
    for i, ((expr, desc), value) in enumerate(zip(keys, values)):
        same = [e.is_not_distinct_from(v) for (e, _d), v in zip(keys[:i], values[:i])]
        beyond.append(and_(*same, expr < value if desc else expr > value))
    return or_(*beyond)


def search(session: Session, query: str, limit: int = 500, offset: int = 0,
           after: tuple[str, str, int] | None = None) -> list[Track]:
    """Matches in `sort:` order, else QUEUE_ORDER. `after` is a QUEUE_ORDER
    cursor whose last item is the track id; under `sort:` that track's position is used."""
    stmt, order, _limit = _query(session, query)
    if after is not None:
        stmt = stmt.where(_after_sorted(session, _order_keys(order), after[2]) if order else after_position(after))
    stmt = stmt.order_by(*_order_by(order)).offset(offset)
    if limit and limit > 0:  # limit <= 0 means unbounded (e.g. tagging queue)
        stmt = stmt.limit(limit)
    return list(session.exec(stmt).all())


def ids(session: Session, query: str) -> list[int]:
    """Every matching track id, unordered and unbounded (Library grouping by crates)."""
    stmt = _build_query(session, query)
    if stmt is None:
        return []
    return list(session.execute(stmt.with_only_columns(Track.id)).scalars().all())


# A Library view asks for dozens of counts within ONE search at once (the energy map: 44 to 54 requests), and building
# that search costs far more than a count inside it: on the owner's library (4,368 tracks, a backup copy, 2026-12-05)
# a free-text or `artist:` search took 0.3 to 2.3 s to build and a count with its ids in hand 0.1 to 1 ms, so a view
# under such a search took 15 to 34 s. The last `within`'s ids are therefore kept: while no commit reached either
# database (`library_stamp`) and for at most WITHIN_KEPT_S, since a search can also read the clock (`added:30`).
WITHIN_KEPT_S = 30.0
_within_lock = threading.Lock()
_within_kept: tuple[tuple, str, float, list[int]] | None = None


def _within_ids(session: Session, within: str) -> list[int]:
    from .canonical_library import catalog_session_matches
    from .library_stamp import library_stamp

    global _within_kept
    # Read before the build: a write during it files the ids under the older stamp, and the next call reads again.
    stamp = library_stamp() if catalog_session_matches(session) else None
    if stamp is None:
        return ids(session, within)
    # One read at a time: a view's requests arrive together, and the others take the first one's ids.
    with _within_lock:
        kept = _within_kept
        if kept is not None and kept[0] == stamp and kept[1] == within and time.monotonic() - kept[2] < WITHIN_KEPT_S:
            return kept[3]
        found = ids(session, within)
        _within_kept = (stamp, within, time.monotonic(), found)
        return found


def _among(session: Session, within: str):
    """Criterion: the track is one of those the search `within` selects (its `limit:N` included).
    The ids are read first, never a subquery: two searches with free text in one statement
    would share the FTS bind names (`fts_include`), and the last value would silently win."""
    return ids_in(Track.id, _within_ids(session, within))


def count(session: Session, query: str, within: str = "") -> int:
    """Count matches for a query without materialising rows — used by the
    dashboard review-queue cards and Memory Crate badges. With `within`, only
    the matches among the tracks that search selects (the Library's views)."""
    from sqlalchemy import func

    stmt = _build_query(session, query)
    if stmt is None:
        return 0
    if within.strip():
        stmt = stmt.where(_among(session, within))
    total = session.execute(
        select(func.count()).select_from(stmt.subquery())
    ).scalar_one()
    return int(total)
