"""SQLModel ORM models for CrateMind.

Identity strategy is layered: absolute_path is the primary key for upsert, but
quick_hash / full_hash / fingerprint provide content identity so libraries that
move on disk are not lost. See services/scanner.py.
"""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Optional

from sqlalchemy import Boolean, CheckConstraint, Column, ForeignKey, Index, Integer, LargeBinary, Text, UniqueConstraint, text
from sqlmodel import JSON, Field, SQLModel


def _now() -> datetime:
    return datetime.now(UTC)


class Track(SQLModel, table=True):
    __tablename__ = "tracks"

    id: Optional[int] = Field(default=None, primary_key=True)
    absolute_path: str = Field(index=True, unique=True)
    normalized_path: str = ""
    volume_root: Optional[str] = None
    file_name: str = ""
    extension: str = ""
    file_size: Optional[int] = None
    modified_time: Optional[float] = None  # filesystem st_mtime (unix seconds)
    created_time: Optional[float] = None   # filesystem st_birthtime, else st_ctime

    # stream info (ffprobe)
    duration: Optional[float] = None
    bitrate: Optional[int] = None
    sample_rate: Optional[int] = None
    channels: Optional[int] = None
    codec: Optional[str] = None
    container: Optional[str] = None

    # embedded tags (mutagen)
    artist: Optional[str] = None
    artist_normalized: Optional[str] = Field(default=None, index=True)
    title: Optional[str] = None
    album: Optional[str] = None
    label: Optional[str] = None
    year: Optional[int] = None
    genre: Optional[str] = None
    comment: Optional[str] = None
    bpm: Optional[float] = None
    key_text: Optional[str] = None
    rating: Optional[int] = None

    # The file's own tags as written («Καθαρά ονόματα», plan 2026-11-27-name-cleaning-integration): NFC, trimmed,
    # the first value of the frame, before any of read_tags' clean-up or the folder fallback. An observation the
    # scanner refreshes; only services/names_store.py reads it. `raw_state`: NULL = never read since the columns
    # were added, "ok", or "unreadable". `exclude` keeps all five out of every model_dump, so out of every payload.
    raw_artist: Optional[str] = Field(default=None, exclude=True)
    raw_title: Optional[str] = Field(default=None, exclude=True)
    raw_album: Optional[str] = Field(default=None, exclude=True)
    raw_track_no: Optional[str] = Field(default=None, exclude=True)
    raw_state: Optional[str] = Field(default=None, exclude=True)

    # audio analysis — computed from the audio itself; NEVER overwrites the
    # tag-derived bpm/key_text above. See services/audio_analysis.py.
    bpm_analyzed: Optional[float] = None
    bpm_analyzed_raw: Optional[float] = None
    bpm_analyzed_confidence: Optional[float] = None
    bpm_analyzed_method: Optional[str] = None
    key_analyzed: Optional[str] = None
    key_analyzed_confidence: Optional[float] = None
    key_analyzed_method: Optional[str] = None  # audio_analysis.KEY_METHOD that produced key_analyzed
    # djay's key for the track ("A minor"), mirrored from its djay track_beatgrids row by
    # djay_import.sync_djay_keys; one of the three keys musical_key.resolve_key weighs after a key tag.
    key_djay: Optional[str] = None
    # Traktor's key for the track (same notation as key_djay), read from a private copy of Traktor's
    # collection.nml by traktor_import.run_import; the third key musical_key.resolve_key weighs.
    key_traktor: Optional[str] = None
    # A key the user picked by hand, as a Camelot code ("8A"); written only by POST/DELETE /tracks/{id}/key.
    # musical_key.resolve_key shows it before the key tag and the three analyses. No scan, analysis or import
    # writes or clears it.
    key_manual: Optional[str] = None
    # KeyNet's key ("A minor"), a fourth analysis that counts only next to key_analyzed (musical_key.resolve_key,
    # 2026-12-15), and the key_keynet.METHOD that produced it. Written only by the analysis (services/key_keynet.py).
    key_keynet: Optional[str] = None
    key_keynet_method: Optional[str] = None
    analyzed_at: Optional[datetime] = None
    analysis_error: Optional[str] = None
    bpm_essentia: Optional[float] = None
    bpm_essentia_confidence: Optional[float] = None
    bpm_essentia_method: Optional[str] = None
    essentia_analyzed_at: Optional[datetime] = None
    essentia_error: Optional[str] = None
    bpm_disagreement: Optional[bool] = Field(default=None, index=True)
    bpm_disagreement_percent: Optional[float] = None
    bpm_reccobeats: Optional[float] = None
    reccobeats_track_id: Optional[str] = Field(default=None, index=True)
    key_reccobeats: Optional[str] = None
    reccobeats_source: Optional[str] = None
    reccobeats_catalog_checked_at: Optional[datetime] = None
    reccobeats_catalog_error: Optional[str] = None
    reccobeats_analyzed_at: Optional[datetime] = None
    reccobeats_error: Optional[str] = None
    getsongbpm_song_id: Optional[str] = None
    bpm_getsongbpm: Optional[float] = None
    key_getsongbpm: Optional[str] = None
    getsongbpm_updated_at: Optional[datetime] = None
    getsongbpm_error: Optional[str] = None
    bpm_consensus: Optional[float] = None
    bpm_consensus_sources: Optional[str] = None
    bpm_needs_review: Optional[bool] = Field(default=None, index=True)
    # The tempo of CrateMind's own beatgrid when that grid is confident and steady, else NULL
    # (services/tempo.py grid_tempo). Derived from track_beatgrids; it outranks the automatic sources.
    bpm_grid: Optional[float] = None
    cyanite_track_id: Optional[str] = None
    cyanite_status: Optional[str] = None
    bpm_cyanite: Optional[float] = None
    bpm_cyanite_range_adjusted: Optional[float] = None
    key_cyanite: Optional[str] = None
    cyanite_updated_at: Optional[datetime] = None
    cyanite_error: Optional[str] = None
    # Whole-track loudness (services/playback_loudness.py): integrated LUFS and true peak (dBTP).
    # measured_at set with NULL values = a silent file; measured_at NULL = not measured yet.
    loudness_lufs: Optional[float] = None
    loudness_peak_db: Optional[float] = None
    loudness_measured_at: Optional[datetime] = None
    # File quality (services/audio_quality.py): a verdict code (`quality`: ok, transcode, clipped, damaged, low,
    # unknown), the effective bandwidth in Hz, the audio stream's own kbps (lossy files), clipping events per minute
    # and the decoder's error lines. `quality_measured_at` NULL = not measured yet; `quality_method` older than
    # audio_quality.METHOD = measured again by the next analysis. Derived from the file, never edited by hand.
    quality: Optional[str] = None
    quality_cutoff_hz: Optional[int] = None
    quality_kbps: Optional[int] = None
    quality_clips: Optional[float] = None
    quality_errors: Optional[int] = None
    quality_method: Optional[int] = Field(default=None, exclude=True)
    quality_measured_at: Optional[datetime] = Field(default=None, exclude=True)
    # «Λίστα αντικατάστασης» (services/replace_list.py): when the owner chose to keep a suspect file as it is
    # («Αγνόησε»), and the verdict the file had before its bytes last changed (written by the scanner, so a file put
    # in place of a transcode shows as waiting for a new measurement, then as replaced). Both cleared or rewritten
    # with the other quality columns when the file changes.
    quality_ignored_at: Optional[datetime] = Field(default=None, exclude=True)
    quality_before_change: Optional[str] = Field(default=None, exclude=True)
    quality_audio: Optional[str] = Field(default=None, exclude=True)  # hashing.bound_audio: the audio the verdict is about

    # content identity
    quick_hash: Optional[str] = Field(default=None, index=True)
    full_hash: Optional[str] = Field(default=None, index=True)

    # play stats (denormalised for fast filtering)
    play_count: int = 0
    last_played_at: Optional[datetime] = None

    imported_at: datetime = Field(default_factory=_now)
    last_scanned_at: datetime = Field(default_factory=_now)
    missing: bool = Field(default=False, index=True)


class TrackCue(SQLModel, table=True):
    """Independent listening bookmarks; rescans only update their parent track."""

    __tablename__ = "track_cues"
    __table_args__ = (
        CheckConstraint(
            "typeof(position_ms) = 'integer' AND position_ms >= 0",
            name="ck_track_cues_position_ms",
        ),
        CheckConstraint("kind IN ('entry', 'exit', 'cue')", name="ck_track_cues_kind"),
        CheckConstraint("label IS NULL OR length(label) <= 120", name="ck_track_cues_label"),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"),
                         nullable=False, index=True)
    )
    position_ms: int = Field(ge=0)
    kind: str
    label: Optional[str] = Field(default=None, max_length=120)
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class TrackBeatgrid(SQLModel, table=True):
    """A track's beatgrid, one row per source: "djay" (imported; a read-only copy, never written back)
    or "cratemind" (detected from the audio by services/beatgrid_detect.py; a steady grid, or a beat list for a track
    with sections, where a row without an anchor records that no grid could be made).

    `straight` rows are rendered as `anchor_s + k * 60 / bpm`; otherwise `beats`
    holds the raw beat times as little-endian float32 seconds."""

    __tablename__ = "track_beatgrids"
    __table_args__ = (UniqueConstraint("track_id", "source", name="uq_track_beatgrids_track_source"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False)
    )
    source: str = "djay"
    source_uuid: str = ""
    bpm: Optional[float] = None
    straight: bool = False
    anchor_s: Optional[float] = None
    first_downbeat_index: Optional[int] = None
    beats: Optional[bytes] = Field(default=None, sa_column=Column(LargeBinary, nullable=True))
    residual_ms: Optional[float] = None
    confidence: Optional[float] = None
    edited: bool = False
    key_index: Optional[int] = None  # raw djay key index; djay_import.djay_key names it
    source_version: Optional[int] = None
    imported_at: datetime = Field(default_factory=_now)
    # CrateMind rows: the bar line's share of the bar vote (0.25 = a coin toss between the four beats).
    # None on djay rows and on CrateMind rows measured before it was stored (filled when the grid is measured again).
    downbeat_confidence: Optional[float] = None


class TrackDownbeat(SQLModel, table=True):
    """A downbeat the user marked in the deck (CrateMind-owned phase reference; never written to a DJ app)."""

    __tablename__ = "track_downbeats"

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False, unique=True)
    )
    downbeat_s: float
    updated_at: datetime = Field(default_factory=_now)


class TrackStructure(SQLModel, table=True):
    """A track's sections and phrase lines, measured by services/track_structure.py along CrateMind's own beat
    grid (CrateMind-owned; never written to a DJ app). `data` is JSON: sections, anchors and phrase times in
    seconds; None records that the track has no structure to read, so it is not decoded again."""

    __tablename__ = "track_structures"

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False, unique=True)
    )
    version: int
    quality: Optional[float] = None
    data: Optional[str] = None
    created_at: datetime = Field(default_factory=_now)
    entrances: Optional[str] = Field(default=None, sa_type=Text)


class DropVerdict(SQLModel, table=True):
    """An explicit answer about a bass entrance, with the feature snapshot available at answer time."""

    __tablename__ = "drop_verdicts"

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False, index=True)
    )
    start_s: float
    verdict: bool
    features: Optional[str] = Field(default=None, sa_type=Text)
    feature_set: Optional[int] = None
    revision: int
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class DropModel(SQLModel, table=True):
    """One learning round and its outcome, including rounds that did not produce a fit."""

    __tablename__ = "drop_models"

    id: Optional[int] = Field(default=None, primary_key=True)
    created_at: datetime = Field(default_factory=_now)
    feature_set: int
    weights: Optional[str] = Field(default=None, sa_type=Text)
    trained_through: int
    verdicts: int
    tracks: int
    scores: Optional[str] = Field(default=None, sa_type=Text)
    adopted: bool = False
    state: str
    reason: Optional[str] = None


class TrackSound(SQLModel, table=True):
    """A track's sound (timbre and groove) as services/sound_features.py measured it, for «Παρόμοιος ήχος»
    (CrateMind-owned and derived: the analysis measures it again from the audio). `vector` is float32 bytes in
    the layout of `method`; None records a file that decoded but had nothing to measure, so it is not read again."""

    __tablename__ = "track_sounds"

    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False, unique=True)
    )
    method: str
    vector: Optional[bytes] = Field(default=None, sa_column=Column(LargeBinary, nullable=True))
    # The BPM the groove was folded with (sound_features.groove_bpm; None: no groove). A track whose BPM no longer
    # fits it (`groove_stale`: a BPM gained, an octave fixed) is measured again by the next only-new run.
    bpm: Optional[float] = None
    # «Οικογένειες ήχου» (services/sound_families.py): the family the track's vector fell into (1-based) and the
    # clustering method that put it there. Derived: the analysis step after the vectors writes them, and a new vector
    # clears them until that step runs.
    family: Optional[int] = None
    family_method: Optional[str] = None
    created_at: datetime = Field(default_factory=_now)


class ArtistProfile(SQLModel, table=True):
    __tablename__ = "artist_profiles"

    id: Optional[int] = Field(default=None, primary_key=True)
    normalized_name: str = Field(index=True, unique=True)
    canonical_name: str = Field(index=True)
    aliases_json: Optional[str] = None
    track_count: int = 0

    scene_cluster: Optional[str] = None
    primary_subgenre: Optional[str] = None
    secondary_subgenres_json: Optional[str] = None
    typical_bpm_min: Optional[float] = None
    typical_bpm_max: Optional[float] = None
    energy_min: Optional[float] = None
    energy_max: Optional[float] = None
    set_role_hints_json: Optional[str] = None
    confidence_label: Optional[str] = None
    needs_review: bool = Field(default=False, index=True)
    notes: Optional[str] = None
    raw_llm_json: Optional[str] = None
    last_enriched_at: Optional[datetime] = None

    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class ArtistReview(SQLModel, table=True):
    __tablename__ = "artist_reviews"
    artist_id: int = Field(foreign_key="artist_profiles.id", primary_key=True)
    baseline_json: str
    candidate_json: Optional[str] = None
    state: str = "pending"
    error: Optional[str] = None
    confirmed_choice: Optional[str] = None
    confirmed_at: Optional[datetime] = None
    updated_at: datetime = Field(default_factory=_now)


class TrackDJProfile(SQLModel, table=True):
    __tablename__ = "track_dj_profile"

    track_id: int = Field(foreign_key="tracks.id", primary_key=True)

    # 1-10 / 1-5 numeric taste axes
    energy: Optional[int] = None
    intensity: Optional[int] = None
    darkness: Optional[int] = None
    melody: Optional[int] = None
    weirdness: Optional[int] = None
    mixability: Optional[int] = None
    confidence: Optional[int] = None
    chaos_level: Optional[int] = None
    valence: Optional[int] = None  # 1-10, arousal x valence (therapy profile)

    # enums / free categorical
    set_role: Optional[str] = None          # builder/bridge/peak/reset/closer/afterhours (csv)
    transition_role: Optional[str] = None   # safe_blend/dramatic_cut/... (csv)
    groove_type: Optional[str] = None
    vocal_density: Optional[str] = None
    breakdown_profile: Optional[str] = None
    drop_profile: Optional[str] = None
    bassline_type: Optional[str] = None
    lead_character: Optional[str] = None
    psy_substyle: Optional[str] = None
    festival_time: Optional[str] = None
    ritual_factor: Optional[str] = None
    crowd_risk: Optional[str] = None
    personal_status: str = Field(default="unknown", index=True)

    # tempo transition helpers
    tempo_bridge_score: Optional[int] = None
    bpm_jump_tolerance: Optional[str] = None   # native/can_push_up/can_push_down/do_not_warp
    can_cut_into: Optional[bool] = None
    can_cut_out_of: Optional[bool] = None
    dramatic_transition_candidate: Optional[bool] = None

    notes: Optional[str] = None
    human_confirmed: bool = Field(default=False, index=True)
    updated_at: Optional[datetime] = Field(default_factory=_now)


class Tag(SQLModel, table=True):
    __tablename__ = "tags"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True, index=True)
    category: Optional[str] = None


class Facet(SQLModel, table=True):
    """A user vocabulary. Its values are Tag rows with category == key and
    name == f"{key}:{value}", written only through services/facets.py."""
    __tablename__ = "facets"
    id: Optional[int] = Field(default=None, primary_key=True)
    key: str = Field(unique=True, index=True)
    label: str
    multi: bool = True
    sort_order: int = 0


class TrackTag(SQLModel, table=True):
    __tablename__ = "track_tags"
    track_id: int = Field(foreign_key="tracks.id", primary_key=True)
    tag_id: int = Field(foreign_key="tags.id", primary_key=True)
    source: str = "human"
    confidence: Optional[float] = None


class Fingerprint(SQLModel, table=True):
    __tablename__ = "fingerprints"
    track_id: int = Field(foreign_key="tracks.id", primary_key=True)
    chromaprint: Optional[str] = None
    duration_seconds: Optional[float] = None
    fingerprinted_at: Optional[datetime] = Field(default_factory=_now)


class DuplicateGroup(SQLModel, table=True):
    __tablename__ = "duplicate_groups"
    id: Optional[int] = Field(default=None, primary_key=True)
    reason: Optional[str] = None
    status: str = Field(default="needs_review", index=True)  # needs_review/resolved/ignored
    created_at: datetime = Field(default_factory=_now)


class DuplicateGroupTrack(SQLModel, table=True):
    __tablename__ = "duplicate_group_tracks"
    group_id: int = Field(foreign_key="duplicate_groups.id", primary_key=True)
    track_id: int = Field(foreign_key="tracks.id", primary_key=True)
    role: Optional[str] = None  # master / duplicate / different_edit / not_duplicate


class DJSet(SQLModel, table=True):
    __tablename__ = "sets"
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    date: Optional[str] = None
    target_duration: Optional[int] = None  # minutes
    target_bpm_arc: Optional[str] = None
    target_energy_arc: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime = Field(default_factory=_now)


class SetTrack(SQLModel, table=True):
    __tablename__ = "set_tracks"
    set_id: int = Field(foreign_key="sets.id", primary_key=True)
    position: int = Field(primary_key=True)
    track_id: int = Field(foreign_key="tracks.id")
    note: Optional[str] = None


class SetTransition(SQLModel, table=True):
    """A set's transition between an ordered pair of tracks (CrateMind-owned).

    Keyed by the pair, not by position, so it survives reorders; a pair that is
    no longer adjacent is ignored on read. Deleting either track removes it."""

    __tablename__ = "set_transitions"
    __table_args__ = (
        UniqueConstraint("set_id", "from_track_id", "to_track_id", name="uq_set_transitions_pair"),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    set_id: int = Field(foreign_key="sets.id", index=True)
    from_track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False)
    )
    to_track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False)
    )
    preset: str
    bars: int
    volume_curve: str
    eq_curve: str
    filter_curve: str
    loop_beats: Optional[int] = None
    out_anchor_s: Optional[float] = None
    in_anchor_s: Optional[float] = None
    tempo_match: bool = True
    updated_at: datetime = Field(default_factory=_now)
    curve_points: Optional[dict[str, Any]] = Field(default=None, sa_type=JSON(none_as_null=True))


class TrackPairNote(SQLModel, table=True):
    __tablename__ = "track_pair_notes"
    id: Optional[int] = Field(default=None, primary_key=True)
    from_track_id: int = Field(foreign_key="tracks.id", index=True)
    to_track_id: int = Field(foreign_key="tracks.id", index=True)
    rating: Optional[int] = None
    transition_type: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime = Field(default_factory=_now)


class PlayEvent(SQLModel, table=True):
    __tablename__ = "play_events"
    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(foreign_key="tracks.id", index=True)
    set_id: Optional[int] = Field(default=None, foreign_key="sets.id")
    played_at: Optional[datetime] = Field(default_factory=_now)  # start of the play
    context: Optional[str] = None
    crowd_reaction: Optional[int] = None
    notes: Optional[str] = None
    # Recorded plays only (manual and set-logged rows leave these empty).
    deck: Optional[str] = None  # "A" / "B"
    ended_at: Optional[datetime] = None
    played_seconds: Optional[float] = None


class AuditLog(SQLModel, table=True):
    __tablename__ = "audit_log"
    id: Optional[int] = Field(default=None, primary_key=True)
    action: str
    entity_type: Optional[str] = None
    entity_id: Optional[int] = None
    before_json: Optional[str] = None
    after_json: Optional[str] = None
    created_at: datetime = Field(default_factory=_now)


class TagWrite(SQLModel, table=True):
    """One write of title, artist or genre into a file's own tags (services/tag_writer.py), and what undo
    needs: `frames_json` holds each written frame's old and new raw bytes and the old and new ID3v1 ranges
    (base64). An undo is a row of its own (`undo_of`). A row left `pending` is a write that never finished."""

    __tablename__ = "tag_writes"

    id: Optional[int] = Field(default=None, primary_key=True)
    batch_id: str = Field(index=True)
    # Kept when the track row goes: the file still carries what was written.
    track_id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="SET NULL"), nullable=True, index=True),
    )
    path: str
    state: str = Field(default="pending", index=True)  # pending / done / failed
    error: Optional[str] = None
    undo_of: Optional[int] = None  # the tag_writes row this one put back
    fields_json: str  # {"title": {"before": …, "after": …}, …}
    frames_json: str
    size: int
    mtime_ns_before: int
    mtime_ns_after: Optional[int] = None
    quick_hash_before: Optional[str] = None
    quick_hash_after: Optional[str] = None
    block_sha256_before: str
    block_sha256_after: Optional[str] = None
    v1_sha256_before: Optional[str] = None  # empty when the file has no ID3v1 block
    v1_sha256_after: Optional[str] = None
    audio_sha256: str
    created_at: datetime = Field(default_factory=_now)
    undone_at: Optional[datetime] = None


class NameDecision(SQLModel, table=True):
    """«Καθαρά ονόματα»: one answer of the owner (user data; in backups, exchange bundles and the JSON export).

    `kind` is an engine decision kind (spelling, track, same_act, one_act, not_act, bracket_word, album_credit,
    facts, preference), or `accept` («Εντάξει» for a «Για ματιά» track; `value` is the accepted
    «artist | title | folder»), or `setting` (the switch and the loose-folder words; never passed to the engine),
    or `artist_split` (one artist or two for an artist folder: scope `folder:<act key>`, value `one` / `two`;
    read only by the artist pages, never passed to the engine).
    A one-track row carries `track_id` and an empty `scope` (its scope is built from the id, so a merge that
    re-points the key keeps it); every other row carries `scope` and no `track_id`. Undo sets `revoked_at`; a row
    is never deleted or rewritten. At most one active row per (kind, scope) and per (kind, track)."""

    __tablename__ = "name_decisions"
    __table_args__ = (
        Index("ux_name_decisions_active_scope", "kind", "scope", unique=True,
              sqlite_where=text("revoked_at IS NULL AND track_id IS NULL")),
        Index("ux_name_decisions_active_track", "kind", "track_id", unique=True,
              sqlite_where=text("revoked_at IS NULL AND track_id IS NOT NULL")),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str
    scope: str = ""
    track_id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), nullable=True, index=True),
    )
    value: str = ""
    source: str = "owner"  # owner / seed / canonical (a /canonical edit, see canonical_event_id)
    provisional: bool = False
    key_version: Optional[int] = None  # names.KEY_VERSION the scope key was written with (act-scoped rows)
    canonical_event_id: Optional[int] = None  # the identity library's review event a `canonical` row copies
    created_at: datetime = Field(default_factory=_now)
    revoked_at: Optional[datetime] = None


class TrackName(SQLModel, table=True):
    """«Καθαρά ονόματα»: the engine's stored result for one track. Derived: only services/names_store.py writes
    it, a run rewrites only the rows whose result differs, and exchange bundles leave its values out. A present
    track whose raw tags were never read has no row. Status `none` stores an empty artist."""

    __tablename__ = "track_names"

    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True)
    )
    artist: str = ""
    title: str = ""
    folder: str = ""
    status: str = Field(default="sure", index=True)  # sure / look / open / none / hand
    open_code: str = ""
    rules: str = ""  # the rule ids, space-separated
    why_json: str = "[]"  # [[rule, field, Greek sentence], …]
    facts_json: str = "{}"  # tempo, notes, acts, album credit
    off_artist: str = ""  # what the app shows with the switch off
    off_title: str = ""
    ruleset: str = ""
    accepted: bool = False  # a «Για ματιά» row whose current value the owner accepted
    prev_artist: Optional[str] = None  # set by the first unacknowledged change («Άλλαξαν»)
    prev_title: Optional[str] = None
    prev_folder: Optional[str] = None
    changed_at: Optional[datetime] = Field(default=None, index=True)
    changed_cause: Optional[str] = None


class Job(SQLModel, table=True):
    __tablename__ = "jobs"
    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str                       # scan / fingerprint / duplicate_scan
    status: str = Field(default="pending", index=True)  # pending/running/done/error
    total: int = 0
    processed: int = 0
    message: Optional[str] = None
    error: Optional[str] = None
    result: Optional[dict] = Field(default=None, sa_column=Column(JSON))  # a scan or an unscoped analysis: what it found, what each part did
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class SavedSearch(SQLModel, table=True):
    """A 'Memory Crate' — a named search query that re-runs live against the
    library. Like a Serato smart crate, but over your own taste metadata."""
    __tablename__ = "saved_searches"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    query: str
    description: Optional[str] = None
    pinned: bool = Field(default=False)
    sort_order: int = 0
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class PlaylistTrack(SQLModel, table=True):
    """Fixed imported-crate membership, selected by its saved search's playlist:id query."""
    __tablename__ = "playlist_tracks"

    search_id: int = Field(
        sa_column=Column(Integer, ForeignKey("saved_searches.id", ondelete="CASCADE"), primary_key=True)
    )
    track_id: int = Field(
        sa_column=Column(Integer, ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True, index=True)
    )


class SoundCloudTrack(SQLModel, table=True):
    __tablename__ = "soundcloud_tracks"

    soundcloud_track_id: int = Field(primary_key=True)
    urn: Optional[str] = None
    permalink_url: Optional[str] = Field(default=None, index=True)
    title: Optional[str] = Field(default=None, index=True)
    uploader_id: Optional[int] = Field(default=None, index=True)
    uploader_username: Optional[str] = None
    uploader_permalink_url: Optional[str] = None
    duration_ms: Optional[int] = None
    full_duration_ms: Optional[int] = None
    genre: Optional[str] = None
    tag_list: Optional[str] = None
    description: Optional[str] = None
    label_name: Optional[str] = None
    release_date: Optional[str] = None
    created_at: Optional[str] = None
    display_date: Optional[str] = None
    liked_at: Optional[str] = None
    likes_count: Optional[int] = None
    reposts_count: Optional[int] = None
    playback_count: Optional[int] = None
    comment_count: Optional[int] = None
    download_count: Optional[int] = None
    downloadable: Optional[bool] = None
    artwork_url: Optional[str] = None
    waveform_url: Optional[str] = None
    publisher_metadata_json: Optional[str] = None
    raw_json: str
    available: bool = Field(
        default=True,
        sa_column=Column(Boolean, nullable=False, server_default=text("1"), index=True),
    )
    last_seen_run_id: Optional[str] = None
    fetched_at: str


class TrackSoundCloudMatch(SQLModel, table=True):
    __tablename__ = "track_soundcloud_matches"

    track_id: int = Field(foreign_key="tracks.id", primary_key=True)
    soundcloud_track_id: int = Field(
        foreign_key="soundcloud_tracks.soundcloud_track_id", index=True
    )
    confidence: float
    method: str
    reasons_json: str
    matched_at: str
    confirmed_at: Optional[str] = None


class SoundCloudMatchCandidate(SQLModel, table=True):
    __tablename__ = "soundcloud_match_candidates"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'accepted', 'rejected')",
            name="ck_soundcloud_match_candidates_status",
        ),
    )

    track_id: int = Field(foreign_key="tracks.id", primary_key=True)
    soundcloud_track_id: int = Field(
        foreign_key="soundcloud_tracks.soundcloud_track_id", primary_key=True
    )
    score: float
    reasons_json: str
    status: str = Field(default="pending", index=True)
    evaluated_at: str
    decided_at: Optional[str] = None
