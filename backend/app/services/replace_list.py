"""«Λίστα αντικατάστασης»: the files worth replacing with a better copy, in the order that matters for a DJ.

The file-quality check (services/audio_quality.py) gives each file a verdict. This module turns the suspect ones
(damaged, transcode, clipped, low) into a list: who plays which track (status, plays, the last play) decides the
priority, and each row carries its numbers and the search addresses of five stores, which the page opens only on
the owner's click (the app itself sends nothing). «Αγνόησε» (`tracks.quality_ignored_at`) keeps a file off the
list; a file that changed since its verdict (`tracks.quality_before_change`, written by the scanner) shows as
waiting for a new measurement, and one measured again as no longer suspect as replaced.

Read-only towards files: it reads the catalog and writes only `quality_ignored_at` and one audit row, and the
exports write only into the export folder (api/export._dest).
"""
from __future__ import annotations

import csv
import io
import math
import re
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from urllib.parse import quote

from sqlalchemy import func, or_
from sqlmodel import Session, select

from ..models import Track, TrackDJProfile
from . import export_names

SUSPECT = ("damaged", "transcode", "clipped", "low")
# How bad each verdict is, for the order inside one priority: a damaged file has gaps, a transcode lies about
# itself, a clipped one is harsh, a low one is honest but dull.
SEVERITY = {"damaged": 0, "transcode": 1, "clipped": 2, "low": 3}
# The frontend's QUALITY_LABEL (lib/fileQuality.ts), compared by frontend/tests/replaceList.test.ts.
VERDICT_LABEL = {"ok": "OK", "transcode": "Ύποπτο transcode", "clipped": "Clipping", "damaged": "Χαλασμένο",
                 "low": "Χαμηλή ποιότητα", "unknown": "Άγνωστο"}

RECENT_DAYS = 90            # a track played within this many days is in use
HIGH, MID, LOW = 1, 2, 3
PRIORITY_WORD = {HIGH: "Υψηλή", MID: "Μεσαία", LOW: "Χαμηλή"}   # the page's PRIORITY_LABEL (twin vectors)
STATES = ("replace", "pending", "ignored", "replaced")

# Where «Αναζήτηση» looks: the store's name and its search address, the words appended percent-encoded (UTF-8).
STORES = (
    ("bandcamp", "Bandcamp", "https://bandcamp.com/search?q="),
    ("beatport", "Beatport", "https://www.beatport.com/search?q="),
    ("juno", "Juno Download", "https://www.junodownload.com/search/?q%5Ball%5D%5B%5D="),
    ("traxsource", "Traxsource", "https://www.traxsource.com/search?term="),
    ("soundcloud", "SoundCloud", "https://soundcloud.com/search?q="),
)
_NOISE = re.compile(r"\s*[\(\[](?:original mix|extended mix|original)[\)\]]", re.IGNORECASE)
_PLACEHOLDER = {word.casefold() for word in ("", "unknown", "unknown artist", "Άγνωστος καλλιτέχνης", "various artists", "va")}


def search_text(artist: str | None, title: str | None) -> str:
    """The words a store search gets: «artist title», without «(Original Mix)», a placeholder artist left out."""
    clean_title = " ".join(_NOISE.sub("", title or "").split())
    clean_artist = " ".join((artist or "").split())
    if clean_artist.casefold() in _PLACEHOLDER:
        clean_artist = ""
    return " ".join(part for part in (clean_artist, clean_title) if part)


def store_links(text: str) -> list[dict]:
    """One search address per store; none for empty words. The page builds the same addresses (`storeLinks` in
    frontend/src/lib/replaceList.ts, compared through backend/tests/fixtures/twins/store_links.json)."""
    if not text.strip():
        return []
    words = quote(text.strip(), safe="")
    return [{"store": key, "name": name, "url": base + words} for key, name, base in STORES]


def _aware(moment: datetime | None) -> datetime | None:
    if moment is None:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _status_word(status: str | None, profile: str) -> str | None:
    if status == "weapon":
        return "εγκεκριμένο" if profile == "therapy" else "banger"
    if status == "approved":
        return "εγκεκριμένο"
    return None


def _ago(days: int) -> str:
    if days <= 0:
        return "παίχτηκε σήμερα"
    if days == 1:
        return "παίχτηκε χθες"
    return f"παίχτηκε πριν {days} μέρες"


def priority(status: str | None, play_count: int | None, last_played_at: datetime | None,
             now: datetime, profile: str = "dj") -> tuple[int, list[str]]:
    """(priority, its reasons in Greek). High: a banger or an approved track, or one played within RECENT_DAYS.
    Low: a track marked avoid or retired, or one never played and never rated. Mid: anything played or on test."""
    days = None
    last = _aware(last_played_at)
    if last is not None:
        days = max(0, (now - last).days)
    reasons = []
    word = _status_word(status, profile)
    if word:
        reasons.append(word)
    if days is not None:
        reasons.append(_ago(days))
    plays = play_count or 0
    if plays:
        reasons.append("1 play" if plays == 1 else f"{plays} plays")
    if status in ("avoid", "retired"):
        reasons.insert(0, "απόφυγε" if status == "avoid" else "αποσυρμένο")
        return LOW, reasons
    if word or (days is not None and days <= RECENT_DAYS):
        return HIGH, reasons
    if plays or status == "testing":
        if status == "testing":
            reasons.insert(0, "σε δοκιμή")
        return MID, reasons
    return LOW, reasons


def _state(track: Track) -> str | None:
    if track.quality in SUSPECT:
        return "ignored" if track.quality_ignored_at is not None else "replace"
    if track.quality_before_change in SUSPECT:
        return "pending" if track.quality is None else "replaced"
    return None


def _folder(track: Track) -> str:
    """The track's folder, from its music folder down when the path lies in it."""
    parent = Path(track.absolute_path).parent
    root = Path(track.volume_root) if track.volume_root else None
    if root is not None:
        try:
            rest = parent.relative_to(root)
            return str(Path(root.name) / rest) if str(rest) != "." else root.name
        except ValueError:
            pass
    return str(parent)


def _sort_key(row: dict) -> tuple:
    last = row["last_played_at"]
    return (row["priority"], SEVERITY.get(row["quality"] or row["previous"] or "", 9),
            0 if row["status"] == "weapon" else 1 if row["status"] == "approved" else 2,
            -datetime.fromisoformat(last).timestamp() if last else 0.0,  # newest play first, never played last
            -(row["play_count"] or 0), (row["artist"] or "").casefold(), (row["title"] or "").casefold(), row["id"])


def rows_for(session: Session, tracks: list[tuple[Track, str | None]], profile: str = "dj",
             now: datetime | None = None) -> list[dict]:
    """The list's rows for (track, status) pairs, in priority order."""
    now = now or datetime.now(UTC)
    names = export_names.shown(session, [track for track, _ in tracks])
    rows = []
    for track, status in tracks:
        state = _state(track)
        if state is None:
            continue
        artist, title = export_names.of(track, names)
        tier, reasons = priority(status, track.play_count, track.last_played_at, now, profile)
        last = _aware(track.last_played_at)
        rows.append({
            "id": track.id, "artist": artist, "title": title, "folder": _folder(track),
            "state": state, "quality": track.quality, "previous": track.quality_before_change,
            "cutoff_hz": track.quality_cutoff_hz, "kbps": track.quality_kbps, "clips": track.quality_clips,
            "errors": track.quality_errors, "codec": track.codec, "extension": track.extension,
            "bitrate": track.bitrate, "sample_rate": track.sample_rate,
            "status": status, "play_count": track.play_count or 0,
            "last_played_at": last.isoformat() if last else None,
            "priority": tier, "reasons": reasons,
            "search": search_text(artist, title),
        })
    rows.sort(key=_sort_key)
    return rows


def _present(session: Session, ids: list[int] | None = None):
    stmt = (select(Track, TrackDJProfile.personal_status).join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
            .where(Track.missing.is_(False)))
    if ids is not None:
        stmt = stmt.where(Track.id.in_(ids))
    else:
        stmt = stmt.where((Track.quality.in_(SUSPECT)) | (Track.quality_before_change.in_(SUSPECT)))
    return list(session.exec(stmt).all())


def build(session: Session, profile: str = "dj", now: datetime | None = None) -> dict:
    """The whole list: every row with its state, and the counts the page shows."""
    rows = rows_for(session, _present(session), profile, now)
    counts = {state: 0 for state in STATES}
    verdicts = {verdict: 0 for verdict in SUSPECT}
    for row in rows:
        counts[row["state"]] += 1
        if row["state"] == "replace":
            verdicts[row["quality"]] += 1
    # Never measured, or changed since: everything the check has still to read, except the files listed as waiting.
    unmeasured = session.exec(select(func.count()).select_from(Track).where(
        Track.missing.is_(False), Track.quality_measured_at.is_(None),
        or_(Track.quality_before_change.is_(None), Track.quality_before_change.not_in(SUSPECT)))).one()
    measured = session.exec(select(func.count()).select_from(Track).where(
        Track.missing.is_(False), Track.quality_measured_at.is_not(None))).one()
    return {"rows": rows, "counts": counts, "verdicts": verdicts, "unmeasured": unmeasured, "measured": measured,
            "stores": [{"store": key, "name": name, "base": base} for key, name, base in STORES]}


def set_ignored(session: Session, track_ids: list[int], ignored: bool) -> list[int]:
    """Mark the suspect files as kept (off the list), or put them back; the ids whose mark changed."""
    from . import audit

    changed = []
    stamp = datetime.now(UTC) if ignored else None
    for track in session.exec(select(Track).where(Track.id.in_(sorted(set(track_ids))))).all():
        if ignored and track.quality not in SUSPECT:
            continue  # only a file on the list can be kept off it
        if (track.quality_ignored_at is not None) == ignored:
            continue
        track.quality_ignored_at = stamp
        session.add(track)
        changed.append(track.id)
    if changed:
        audit.log(session, "quality_ignore" if ignored else "quality_unignore", "tracks", None,
                  after={"track_ids": changed}, commit=False)
    session.commit()
    return changed


# ---- grouping and the exports ----------------------------------------------------------------------------------

def group_key(row: dict, by: str) -> str:
    """What a row is grouped by: its shown artist (lower case) or its folder. The page's `groupKey` and `groupRows`
    give the same keys and labels (backend/tests/fixtures/twins/replace_rows.json)."""
    if by == "folder":
        return row["folder"]
    return (row["artist"] or "").strip().lower()


def groups(rows: list[dict], by: str) -> list[tuple[str, list[dict]]]:
    """Rows grouped by artist or folder, each group where its first row stands (the rows keep their order)."""
    out: dict[str, list[dict]] = {}
    for row in rows:
        out.setdefault(group_key(row, by), []).append(row)
    return [(_group_label(members[0], by), members) for members in out.values()]


def _group_label(row: dict, by: str) -> str:
    if by == "folder":
        return row["folder"]
    return (row["artist"] or "").strip() or export_names.UNKNOWN_ARTIST


def _round1(value: float) -> Decimal:
    """One decimal as `toLocaleString` gives it: from the shortest digits of the number, a tie rounded up."""
    return Decimal(repr(float(value))).quantize(Decimal("0.1"), ROUND_HALF_UP)


def _khz(hz: int | float | None) -> str:
    """«~16,5 kHz»: the page's `kHz` (lib/fileQuality.ts)."""
    if not hz:
        return ""
    return f"~{_round1(hz / 1000):,.1f}".replace(",", "\0").replace(".", ",").replace("\0", ".") + " kHz"


_LOSSY = {"mp3": "MP3", "aac": "AAC", "vorbis": "Ogg Vorbis", "opus": "Opus", "wmav2": "WMA"}
_PCM_INT = re.compile(r"^pcm_[su](\d+)")
_PCM_FLOAT = re.compile(r"^pcm_f(\d+)")


def _claim(row: dict) -> str:
    """What the file says it is: «MP3 320 kbps», «AIFF 24-bit», «FLAC»; the page's `claimText`
    (lib/fileQuality.ts), compared through backend/tests/fixtures/twins/replace_rows.json."""
    codec = (row["codec"] or "").lower()
    ext = (row["extension"] or "").lower().lstrip(".")
    if codec.startswith("pcm_"):
        whole, floating = _PCM_INT.match(codec), _PCM_FLOAT.match(codec)
        depth = f"{whole[1]}-bit" if whole else f"{floating[1]}-bit float" if floating else None
        box = "AIFF" if ext in ("aif", "aiff") else "WAV" if ext == "wav" else ext.upper()
        return f"{box} {depth}" if depth else box
    if codec in ("flac", "alac"):
        return codec.upper()
    name = _LOSSY.get(codec, codec.upper())
    if not name:
        return ""
    kbps = row["kbps"] or (math.floor(row["bitrate"] / 1000 + 0.5) if row["bitrate"] else None)   # Math.round
    return f"{name} {kbps} kbps" if kbps else name


def _greek_number(value: float) -> str:
    """At most one decimal, a decimal comma, '.' between thousands: `toLocaleString("el-GR",
    { maximumFractionDigits: 1 })`."""
    text = f"{_round1(value):,.1f}".rstrip("0").rstrip(".")
    return text.replace(",", "\0").replace(".", ",").replace("\0", ".")


def _numbers(row: dict) -> str:
    """The numbers behind a verdict, one line: the page's `qualityNumbers` (same twin vectors)."""
    parts = []
    if row["cutoff_hz"]:
        parts.append(f"Αποκοπή {_khz(row['cutoff_hz'])}")
    claim = _claim(row)
    if claim:
        parts.append(f"δηλώνει {claim}")
    if row["clips"]:
        parts.append(f"clipping {_greek_number(row['clips'])}/λεπτό")
    if row["errors"]:
        parts.append(f"σφάλματα αποκωδικοποίησης: {row['errors']}")
    return " · ".join(parts)


def _verdict_text(row: dict) -> str:
    if row["state"] == "pending":
        return "Περιμένει νέα μέτρηση (ήταν: " + VERDICT_LABEL.get(row["previous"], row["previous"] or "") + ")"
    if row["state"] == "replaced":
        return "Αντικαταστάθηκε (τώρα: " + VERDICT_LABEL.get(row["quality"], row["quality"] or "") + ")"
    return VERDICT_LABEL.get(row["quality"], row["quality"] or "")


CSV_HEADERS = ("Προτεραιότητα", "Γιατί", "Καλλιτέχνης", "Τίτλος", "Ποιότητα", "Αριθμοί", "Φάκελος",
               *(name for _, name, _ in STORES))


def to_csv(rows: list[dict]) -> str:
    """';' between fields, as the app's own CSV export (exporter_csv): Excel under Greek settings splits on ';',
    and the cells hold decimal commas and comma-joined reasons."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";")
    writer.writerow(CSV_HEADERS)
    for row in rows:
        links = {link["store"]: link["url"] for link in store_links(row["search"])}
        writer.writerow([PRIORITY_WORD[row["priority"]], ", ".join(row["reasons"]), row["artist"] or "",
                         row["title"] or "", _verdict_text(row), _numbers(row), row["folder"],
                         *(links.get(key, "") for key, _, _ in STORES)])
    return buffer.getvalue()


def _md(text: str | None) -> str:
    """Markdown-safe inline text."""
    return re.sub(r"([\\`*_\[\]<>|#])", r"\\\1", text or "")


def to_markdown(rows: list[dict], by: str, now: datetime | None = None) -> str:
    now = now or datetime.now(UTC)
    grouped = groups(rows, by)
    lines = ["# Λίστα αντικατάστασης", "",
             f"{now.astimezone().strftime('%d/%m/%Y %H:%M')} · {len(rows)} αρχεία · "
             + ("ανά καλλιτέχνη" if by == "artist" else "ανά φάκελο"), ""]
    for label, members in grouped:
        lines.append(f"## {_md(label)} ({len(members)})")
        lines.append("")
        for row in members:
            name = _md(row["title"]) if by == "artist" else f"{_md(row['artist'])} – {_md(row['title'])}"
            why = f" ({', '.join(row['reasons'])})" if row["reasons"] else ""
            facts = " · ".join(part for part in (_verdict_text(row), _numbers(row)) if part)
            links = " · ".join(f"[{link['name']}]({link['url']})" for link in store_links(row["search"]))
            lines.append(f"- **{name}** — {facts} — προτεραιότητα {PRIORITY_WORD[row['priority']].lower()}{why}"
                         + (f"  \n  {links}" if links else ""))
        lines.append("")
    return "\n".join(lines)


def export_rows(session: Session, track_ids: list[int], profile: str = "dj") -> list[dict]:
    """The rows for the ids the page shows, in the page's order (the page sorts and filters; the export follows it)."""
    by_id = {row["id"]: row for row in rows_for(session, _present(session, track_ids), profile)}
    return [by_id[track_id] for track_id in track_ids if track_id in by_id]
