"""How many tracks wait for work that «Ανάλυση · μόνο νέα» would do: one cheap count for the Library's line.

It reads the catalog only (no file, no DSP import: the API process never loads librosa), and it is a floor,
not the run's exact selection: it leaves out what only the run can find by reading files or structures
(a structure measured in another tempo octave, a grid off the deck's time zero), tracks of a music folder
that is switched off, and tracks whose file would not decode (they would be counted on every visit and no
run could clear them). A track of a folder that is away IS counted: it waits until the drive is back.
"""
from __future__ import annotations

from sqlalchemy import and_, case, func, not_, or_
from sqlmodel import Session, select

from ..config import get_settings
from ..models import Track, TrackBeatgrid, TrackSound, TrackStructure
from . import beatgrid_detect, sound_features, track_structure
from .library_paths import load_path_mappings

# key_detect.METHOD, repeated here because key_detect imports librosa; tests/test_analysis_pending.py compares the two.
KEY_METHOD = "cqt-octave-trained-v2"
# key_keynet.METHOD, repeated here to keep librosa out of the API process.
KEYNET_METHOD = "keynet-mtg-f16-v1"
# audio_quality.METHOD, repeated here for the same reason (it imports NumPy); tests/test_scan_upkeep.py compares them.
QUALITY_METHOD = 1


def keynet_tools() -> bool:
    settings = get_settings()
    return bool(settings.ffmpeg and settings.ffprobe)


def missing_keynet():
    return or_(Track.key_keynet.is_(None), Track.key_keynet_method.is_(None),
               Track.key_keynet_method != KEYNET_METHOD)


def unscored_grid():
    """An own current grid a deck is served (confident, with an anchor) that holds no bar-line score:
    one measured before the score was stored (2026-11-27). The only-new grid phase measures it again,
    once: whatever a measurement stores no longer matches (a grid found carries its score, "no grid"
    has no anchor), and a failed decode stores nothing, so it is tried again like any other. It is
    measured with the hint `refill_octave` chooses, so on the library measured it came out as the grid it was. The
    coalesces keep it from ever being NULL, so `detect_grids` reads it as true or false."""
    grid = TrackBeatgrid
    return and_(grid.source == beatgrid_detect.SOURCE, grid.source_version == beatgrid_detect.VERSION,
                grid.anchor_s.is_not(None), func.coalesce(grid.bpm, 0) > 0,
                func.coalesce(grid.confidence, 0) >= beatgrid_detect.MIN_CONFIDENCE, grid.downbeat_confidence.is_(None))


def _switched_off() -> list[str]:
    """Path prefixes (with their separator) of the music folders switched off in Settings."""
    prefixes = []
    for mapping in load_path_mappings():
        if not mapping.enabled:
            separator = "\\" if mapping.logical_flavor == "windows" else "/"
            prefixes.append(mapping.logical_prefix.rstrip("/\\") + separator)
    return prefixes


def pending(session: Session) -> dict[str, int]:
    """`new`: tracks never analysed. `outdated`: analysed tracks with no beat grid of the current method, a
    structure of an older one, a grid without its bar-line score, no loudness, no sound vector of the current
    method («Παρόμοιος ήχος»), a key of an older method, a missing or old KeyNet key next to an own key
    (when both tools are available), or no file quality of the current method. A vector whose groove no longer
    fits the track's BPM (`sound_features.groove_stale`) is left out: only the run can tell, since the BPM in
    force is Python's."""
    analysed = Track.analyzed_at.is_not(None)
    decoded = and_(analysed, or_(Track.analysis_error.is_(None), not_(Track.analysis_error.startswith("decode:"))))
    grid_now = select(TrackBeatgrid.track_id).where(TrackBeatgrid.source == beatgrid_detect.SOURCE,
                                                    TrackBeatgrid.source_version == beatgrid_detect.VERSION)
    old_structure = select(TrackStructure.track_id).where(TrackStructure.version != track_structure.VERSION)
    sound_now = select(TrackSound.track_id).where(TrackSound.method == sound_features.METHOD)
    old_key = or_(Track.key_analyzed_method.is_(None), Track.key_analyzed_method != KEY_METHOD)
    if keynet_tools():
        old_key = or_(old_key, missing_keynet())
    outdated = or_(
        and_(decoded, or_(Track.id.not_in(grid_now), Track.id.in_(old_structure),
                          Track.id.in_(select(TrackBeatgrid.track_id).where(unscored_grid())),
                          Track.loudness_measured_at.is_(None), Track.id.not_in(sound_now))),
        and_(analysed, Track.key_analyzed.is_not(None), old_key),
        and_(analysed, or_(Track.quality_measured_at.is_(None), Track.quality_method.is_(None),
                           Track.quality_method != QUALITY_METHOD)),
    )
    count = lambda condition: func.coalesce(func.sum(case((condition, 1), else_=0)), 0)  # noqa: E731
    stmt = select(count(Track.analyzed_at.is_(None)), count(outdated)).where(Track.missing == False)  # noqa: E712
    for prefix in _switched_off():
        stmt = stmt.where(not_(Track.absolute_path.startswith(prefix, autoescape=True)))
    new, old = session.exec(stmt).one()
    return {"new": int(new), "outdated": int(old)}
