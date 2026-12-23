"""API request/response schemas (Pydantic v2)."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .services.set_transitions import BARS_MAX, LOOP_BEATS, EqCurve, FilterCurve, Preset, VolumeCurve
from .services.tempo_ranges import DjRangeKey, TempoRangeKey


CueKind = Literal["entry", "exit", "cue"]
# SQLite INTEGER storage is signed 64-bit; reject larger JSON integers as 422.
CuePosition = Annotated[int, Field(strict=True, ge=0, le=9223372036854775807)]
CueLabel = Annotated[str, Field(max_length=120)]


class CueCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    position_ms: CuePosition
    kind: CueKind
    label: CueLabel | None = None


class DownbeatSet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    downbeat_s: float


class CueUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    position_ms: CuePosition | None = None
    kind: CueKind | None = None
    label: CueLabel | None = None

    @field_validator("position_ms", "kind")
    @classmethod
    def required_when_supplied(cls, value):
        if value is None:
            raise ValueError("field cannot be null")
        return value


class CueResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    track_id: int
    position_ms: int
    kind: CueKind
    label: str | None
    created_at: datetime
    updated_at: datetime

    @field_validator("created_at", "updated_at")
    @classmethod
    def utc_timestamp(cls, value: datetime) -> datetime:
        # SQLite drops timezone offsets; these server-written values are UTC.
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class ProfileUpdate(BaseModel):
    """Partial DJ-profile update. Only provided fields are written.

    The ratings are range-checked 0-10, never "band values only": a stored 0 and
    every older 1-10 value stay legal, and therapy writes all ten steps. The
    words (status, role, voice, floor risk) are checked against their lists by
    ``taste_profile.profile_value_error`` in the routes, which knows the stored value."""
    energy: Optional[int] = Field(default=None, ge=0, le=10)
    intensity: Optional[int] = Field(default=None, ge=0, le=10)
    darkness: Optional[int] = Field(default=None, ge=0, le=10)
    melody: Optional[int] = Field(default=None, ge=0, le=10)
    weirdness: Optional[int] = Field(default=None, ge=0, le=10)
    mixability: Optional[int] = Field(default=None, ge=0, le=10)
    confidence: Optional[int] = Field(default=None, ge=0, le=10)
    chaos_level: Optional[int] = Field(default=None, ge=0, le=10)
    valence: Optional[int] = Field(default=None, ge=1, le=10)
    set_role: Optional[str] = None
    transition_role: Optional[str] = None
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
    personal_status: Optional[str] = None
    tempo_bridge_score: Optional[int] = None  # unchecked: no scale was ever defined for it
    bpm_jump_tolerance: Optional[str] = None
    can_cut_into: Optional[bool] = None
    can_cut_out_of: Optional[bool] = None
    dramatic_transition_candidate: Optional[bool] = None
    notes: Optional[str] = None
    human_confirmed: Optional[bool] = None


class BatchProfileUpdate(BaseModel):
    """Scope: non-empty track_ids xor query (query "" = whole library)."""
    track_ids: list[int] = []
    query: Optional[str] = None
    profile: Optional[ProfileUpdate] = None
    add_tag_ids: list[int] = []
    remove_tag_ids: list[int] = []
    dry_run: bool = False


class TagCreate(BaseModel):
    name: str
    category: Optional[str] = None


class TagAssign(BaseModel):
    tag_id: Optional[int] = None
    name: Optional[str] = None  # create-or-get by name if id absent


class DuplicateResolve(BaseModel):
    status: str = "resolved"           # resolved / ignored
    master_track_id: Optional[int] = None
    roles: dict[int, str] = {}         # track_id -> master/duplicate/different_edit/not_duplicate


class SetCreate(BaseModel):
    title: str
    date: Optional[str] = None
    target_duration: Optional[int] = None
    target_bpm_arc: Optional[str] = None
    target_energy_arc: Optional[str] = None
    notes: Optional[str] = None


class SetTrackAdd(BaseModel):
    track_id: int
    position: Optional[int] = None
    note: Optional[str] = None


class SetReorder(BaseModel):
    ordered_track_ids: list[int]
    ordered_positions: list[int] | None = None


class PairNoteCreate(BaseModel):
    from_track_id: int
    to_track_id: int
    rating: Optional[int] = None
    transition_type: Optional[str] = None
    notes: Optional[str] = None


class SetTransitionIn(BaseModel):
    from_track_id: int
    to_track_id: int
    preset: Preset
    bars: int = Field(ge=0, le=BARS_MAX)
    volume_curve: VolumeCurve
    eq_curve: EqCurve
    filter_curve: FilterCurve
    loop_beats: int | None = None
    # Range-checked with the tracks' durations by anchor_error() in the route and
    # the importer: a NaN in a 422 body would make the error response unencodable.
    out_anchor_s: float | None = None
    in_anchor_s: float | None = None
    tempo_match: bool = True
    # Validate in the route and importer without echoing non-finite inputs in an error body.
    curve_points: Any = None

    @model_validator(mode="after")
    def consistent(self):
        if (self.preset == "none") != (self.bars == 0):
            raise ValueError("preset 'none' must have 0 bars, and only 'none' may have 0 bars")
        if self.loop_beats is not None and (self.loop_beats not in LOOP_BEATS or self.loop_beats > 4 * self.bars):
            raise ValueError(f"loop_beats must be one of {LOOP_BEATS} and at most 4 × bars")
        return self


class SetTransitionOut(SetTransitionIn):
    id: int | None
    set_id: int
    persisted: bool
    resolved_preset: str | None
    reasons: list[str]
    updated_at: datetime | None

    @field_validator("updated_at")
    @classmethod
    def utc_timestamp(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        # SQLite drops timezone offsets; these server-written values are UTC.
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class RecommendQuery(BaseModel):
    after_track_id: Optional[int] = None
    before_track_id: Optional[int] = None  # bridge target — track this leads INTO
    target_bpm: Optional[float] = None
    target_energy: Optional[int] = None
    target_role: Optional[str] = None
    max_weirdness: Optional[int] = None
    approved_only: bool = False
    need_bridge: bool = False
    limit: int = Field(20, ge=1, le=96)  # the UIs page 96 suggestions 12 at a time
    # The library profile the request comes from: in "therapy" no rating reader of the DJ profile acts
    # (therapy rates «Μελωδία» on ten steps and has no darkness or role control).
    profile: Literal["dj", "therapy"] = "dj"
    # Set Builder's «Ενέργεια» direction; "free" («Ελεύθερα») scores exactly as a request without it.
    energy_direction: Literal["free", "hold", "up", "down"] = "free"
    # Left out with their open duplicate copies; only the set-less route (POST /api/recommend) reads it.
    exclude_ids: list[int] = Field(default_factory=list, max_length=2000)


class ScoreTracksQuery(BaseModel):
    after_track_id: int
    track_ids: list[int] = Field(min_length=1, max_length=20000)  # LIST_LIMIT_MAX (api/tracks.py): one whole list
    reasons: bool = False
    profile: Literal["dj", "therapy"] = "dj"


class SavedSearchCreate(BaseModel):
    name: str
    query: str
    description: Optional[str] = None
    pinned: bool = False


class SavedSearchUpdate(BaseModel):
    name: Optional[str] = None
    query: Optional[str] = None
    description: Optional[str] = None
    pinned: Optional[bool] = None
    sort_order: Optional[int] = None


class ExportRequest(BaseModel):
    all_tracks: bool = False
    set_id: Optional[int] = None
    track_ids: Optional[list[int]] = None
    filename: Optional[str] = None
    overwrite: bool = False
    # The library profile the request comes from (the frontend sends it only from a therapy library): only the
    # Markdown set report reads it, naming each track's set role and energy band in "dj" and neither in "therapy".
    profile: Literal["dj", "therapy"] = "dj"


class RekordboxExportRequest(BaseModel):
    """«Εξαγωγή για Rekordbox (XML)»: one cratemind-rekordbox.xml with a playlist per set, per crate and for the selection."""
    set_ids: list[int] = []
    all_sets: bool = False
    crate_ids: list[int] = []
    track_ids: Optional[list[int]] = None
    selection_name: Optional[str] = None  # the selection's playlist name
    # The page's saved cue-pad layouts (frontend/src/lib/cuePads.ts) by track id: which cue is hot cue A-H. Typed
    # loosely on purpose: `exporter_rekordbox.pad_slots` decides what a layout is, as the decks' `validSlots` does
    # (a slot "1", true or 1.5 is no layout and the default pads apply), never pydantic's coercion.
    pads: dict[int, list[Any]] = {}
    filename: Optional[str] = None
    overwrite: bool = False
    profile: Literal["dj", "therapy"] = "dj"


class ScanRequest(BaseModel):
    mode: Literal["full", "delta"] = "full"
    roots: Optional[list[str]] = None  # override configured roots
    tempo_range: TempoRangeKey = "psy"
    root_ranges: dict[str, DjRangeKey] = {}  # connected music folder -> its window
    allow_mass_missing: bool = False  # the user's go-ahead after the scan guard held a root back
    # Settings › «Σάρωση» › «Fingerprint στα νέα tracks» (on by default; the page sends its switch): the tracks this scan
    # adds get their Chromaprint fingerprint after their analysis. Absent, as from an older page: none.
    fingerprint_new: bool = False


# The parts of an analysis, in the order they run (services/analysis_pending.py PARTS).
AnalysisPart = Literal["tempo", "structure", "loudness", "quality", "sound", "waveforms"]


class AnalyzeRequest(BaseModel):
    """Unscoped by default. A scope is track_ids xor query (query "" = whole
    library); a scoped job re-analyses those tracks, primary-only."""
    force: bool = False
    limit: Optional[int] = None
    tempo_range: TempoRangeKey = "psy"
    root_ranges: dict[str, DjRangeKey] = {}
    track_ids: Optional[list[int]] = None
    query: Optional[str] = None
    dry_run: bool = False
    on_load: bool = False  # «Ανάλυση στη φόρτωση»: one track a deck holds, analysed only for what it lacks
    parts: Optional[list[AnalysisPart]] = None  # only these parts of an «Ανάλυση · μόνο νέα»; None is all of them

    @property
    def scoped(self) -> bool:
        return self.track_ids is not None or self.query is not None

    @model_validator(mode="after")
    def _one_scope(self) -> "AnalyzeRequest":
        if self.track_ids is not None and self.query is not None:
            raise ValueError("Δώσε είτε κομμάτια είτε αναζήτηση.")
        if self.dry_run and not self.scoped:
            raise ValueError("Ο έλεγχος χωρίς εκκίνηση χρειάζεται κομμάτια ή αναζήτηση.")
        if self.on_load and (self.track_ids is None or len(self.track_ids) != 1 or self.dry_run):
            raise ValueError("Η ανάλυση στη φόρτωση θέλει ακριβώς ένα κομμάτι.")
        if self.parts is not None and (not self.parts or self.force or self.scoped):
            raise ValueError("Διάλεξε τουλάχιστον ένα μέρος, μόνο για «Ανάλυση · μόνο νέα».")
        return self


class PlayLog(BaseModel):
    set_id: Optional[int] = None
    context: Optional[str] = None
    crowd_reaction: Optional[int] = None
    notes: Optional[str] = None


class ArtistStatsResponse(BaseModel):
    total_artists: int
    active_artists: int
    unenriched_artists: int
    needs_review_artists: int
    # «Νέα έρευνα για όλους»: artists whose finding was not made by the configured model, and that model's name.
    research_again_artists: int = 0
    research_model: Optional[str] = None


class ArtistEnrichRequest(BaseModel):
    limit: Optional[int] = Field(default=None, ge=1)
    force: bool = False  # re-enrich already-enriched artists (default: skip them)
    # Research again every artist whose finding another (or no) model made; a ready finding stays until its new one is valid.
    again: bool = False

    @model_validator(mode="after")
    def _one_mode(self):
        if self.again and self.force:
            raise ValueError("again and force cannot be combined")
        return self


class SoundCloudImportBatch(BaseModel):
    run_id: str = Field(min_length=1, max_length=128)
    items: list[Any] = Field(default_factory=list, max_length=250)
    complete: bool = False

    @field_validator("run_id")
    @classmethod
    def normalize_run_id(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("run_id must not be blank")
        return normalized


class ArtistReviewChoice(BaseModel):
    choice: Literal["current", "candidate", "manual"]
    subgenre: Optional[str] = Field(default=None, max_length=200)
