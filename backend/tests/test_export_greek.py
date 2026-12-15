"""The CSV's column heads and the set report are Greek (the owner's decision 10, 2026-12-06), in the app's own
words: the heads the frontend also writes are compared with its files. Every name here is invented."""
from __future__ import annotations

import csv
import re
from pathlib import Path

import pytest
from sqlmodel import select

from app.models import DJSet, Facet, Tag, Track, TrackDJProfile, TrackTag
from app.services import names_show
from app.services.musical_key import CALIBRATED_KEY_METHODS
from app.services.taste_profile import ENERGY_BAND_NAMES, OLD_ROLE_LABEL, ROLE_LABEL
from app.services.exporter_csv import _COLUMNS, HEADERS, export_csv
from app.services.exporter_markdown import export_markdown

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib"
# CSV column -> the key of FIELD_LABELS in labels.ts that names the same field (there in lower case).
FIELD_KEYS = {
    "artist": "artist", "energy": "energy", "intensity": "intensity", "darkness": "darkness", "melody": "melody",
    "weirdness": "weirdness", "mixability": "mixability", "confidence": "confidence",
    "transition_role": "transition", "psy_substyle": "substyle", "personal_status": "status",
    "vocal_density": "vocal", "crowd_risk": "crowd",
}


def test_every_column_has_one_greek_head():
    assert list(HEADERS) == _COLUMNS
    assert len(set(HEADERS.values())) == len(HEADERS)
    for column, head in HEADERS.items():
        assert head != column and "_" not in head, column
    latin = {column for column, head in HEADERS.items() if not re.search(r"[α-ωΑ-Ω]", head)}
    # ID, BPM (tag), Key (tag), BPM, Mixability, Key
    assert latin == {"id", "bpm", "key_text", "effective_bpm", "mixability", "effective_key"}
    # The two key columns read as the two BPM columns do: the file's tag, and what the app shows.
    assert (HEADERS["key_text"], HEADERS["effective_key"]) == ("Key (tag)", "Key")
    assert (HEADERS["bpm"], HEADERS["effective_bpm"]) == ("BPM (tag)", "BPM")


def test_the_set_reports_length_counts_hours_and_a_tracks_stays_minutes(tmp_path):
    """The set's length reads h:mm:ss from an hour up; a track's own length stays m:ss, as before."""
    def total(*durations: float) -> tuple[str, list[str]]:
        tracks = [Track(id=i, absolute_path=f"/{i}.wav", artist="Act", title=f"T{i}", duration=d)
                  for i, d in enumerate(durations, 1)]
        text = export_markdown(DJSet(title="Set"), tracks, tmp_path / "s.md", overwrite=True).read_text("utf-8")
        return text.splitlines()[2].split("**Διάρκεια:** ")[1], text.splitlines()[4:]

    assert total(3599)[0] == "59:59"
    assert total(3600)[0] == "1:00:00"
    assert total(1800, 2730.9) == ("1:15:30", ["1. Act — T1 (30:00)", "2. Act — T2 (45:30)"])
    assert total(4530) == ("1:15:30", ["1. Act — T1 (75:30)"])
    assert total(36000 + 61)[0] == "10:01:01"


def test_the_heads_are_the_frontends_words():
    labels = FRONTEND / "labels.ts"
    taste = FRONTEND / "tasteProfile.ts"
    if not labels.is_file() or not taste.is_file():
        pytest.skip("UNKNOWN: the frontend sources are not beside the backend, so the words cannot be compared")
    block = re.search(r"const FIELD_LABELS: Record<string, string> = \{(.*?)\n\};", labels.read_text(encoding="utf-8"), re.S)
    assert block, "FIELD_LABELS not found in labels.ts"
    words = dict(re.findall(r"^\s*(\w+): \"([^\"]+)\",", block.group(1), re.M))
    for column, key in FIELD_KEYS.items():
        stem = HEADERS[column].split(" (")[0]  # «Φωνή (προφίλ)» is the field «Φωνή»
        assert stem.lower() == words[key], column
    assert f'FLOOR_RISK_LABEL = "{HEADERS["crowd_risk"]}"' in taste.read_text(encoding="utf-8")


def test_a_vocabulary_named_like_a_column_gets_a_number_and_therapys_voice_keeps_its_name(db, tmp_path):
    track = Track(absolute_path="/a.wav", title="A")
    db.add(track)
    for key, label in (("f_energy", HEADERS["energy"]), ("voice", "Φωνή")):
        db.add(Facet(key=key, label=label, multi=True))
        db.add(Tag(name=f"{key}:x", category=key))
    db.commit()
    for tag in db.exec(select(Tag)).all():
        db.add(TrackTag(track_id=track.id, tag_id=tag.id))
    db.commit()
    with export_csv(db, [track], tmp_path / "t.csv").open(encoding="utf-8-sig", newline="") as handle:
        heads, row = list(csv.reader(handle, delimiter=";"))
    assert heads[: len(_COLUMNS)] == list(HEADERS.values())
    assert heads[len(_COLUMNS):] == ["Ενέργεια (2)", "Φωνή"]
    assert row[len(_COLUMNS):] == ["x", "x"]


def test_the_set_report_is_greek(tmp_path):
    tracks = [Track(id=1, absolute_path="/a.wav", file_name="a.wav", duration=65),
              Track(id=2, absolute_path="/b.wav", artist="Act", title="Piece", bpm=140, key_text="5A")]
    text = export_markdown(DJSet(title="Set", date="2026-12-06", notes="Γεια."), tracks, tmp_path / "s.md").read_text("utf-8")
    assert text == ("# Set\n\n**Ημερομηνία:** 2026-12-06\n**Tracks:** 2 · **Διάρκεια:** 1:05\n\n"
                    f"1. {names_show.UNKNOWN_ARTIST} — a.wav (1:05)\n2. Act — Piece (--:--) — 140 BPM — 5A\n\n"
                    "## Σημειώσεις\n\nΓεια.\n")
    for word in ("Date", "Duration", "Notes", "Unknown"):
        assert word not in text


def test_a_key_picked_by_hand_reaches_both_exports(db, tmp_path):
    """The exports print the key the app shows (`recommender.effective_key`): a hand key before the tag, and the
    analyses for a track without either, always as a Camelot code (a text no reader takes stays as stored). The
    CSV keeps the file's own tag, as written, in its own column."""
    hand = Track(absolute_path="/a.wav", artist="Act", title="Hand", key_text="Am", key_manual="5A")
    tagged = Track(absolute_path="/b.wav", artist="Act", title="Tagged", key_text="Am", key_djay="E minor")
    measured = Track(absolute_path="/c.wav", artist="Act", title="Measured", key_djay="E minor", key_traktor="9A")
    bare = Track(absolute_path="/d.wav", artist="Act", title="Bare")
    odd = Track(absolute_path="/e.wav", artist="Act", title="Odd", key_text="Am/C")
    tracks = [hand, tagged, measured, bare, odd]
    db.add_all(tracks)
    db.commit()
    text = export_markdown(DJSet(title="Set"), tracks, tmp_path / "s.md").read_text("utf-8")
    assert text.splitlines()[4:] == ["1. Act — Hand (--:--) — 5A", "2. Act — Tagged (--:--) — 8A",
                                     "3. Act — Measured (--:--) — 9A", "4. Act — Bare (--:--)",
                                     "5. Act — Odd (--:--) — Am/C"]
    with export_csv(db, tracks, tmp_path / "t.csv").open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter=";"))
    assert [(row["Key (tag)"], row["Key"], row["Πηγή key"]) for row in rows] == [
        ("Am", "5A", "manual"), ("Am", "8A", "metadata"), ("", "9A", "djay+traktor"), ("", "", ""),
        ("Am/C", "Am/C", "metadata")]
    # Each new column was added after the last fixed one, so no older column moved.
    assert _COLUMNS[-2:] == ["effective_key", "key_source"] and _COLUMNS.index("key_text") == 8


def test_the_key_source_is_resolve_keys_own_word(db, tmp_path):
    """«Πηγή key» holds the stored source word of `musical_key.resolve_key` (the search language's spelling, as the
    BPM source's `metadata`), or the analyses that agree on the shown key joined by "+"."""
    calibrated = next(iter(CALIBRATED_KEY_METHODS))
    own = {"key_analyzed": "5A", "key_analyzed_confidence": 0.9, "key_analyzed_method": calibrated}
    tracks = [
        Track(absolute_path="/a.wav", **own),
        Track(absolute_path="/b.wav", key_djay="7B"),
        Track(absolute_path="/c.wav", key_traktor="7B"),
        Track(absolute_path="/d.wav", key_djay="5A", **own),
        Track(absolute_path="/e.wav", key_djay="A minor", key_traktor="8A", key_analyzed="Am"),
        Track(absolute_path="/f.wav", key_djay="5A", key_traktor="7B"),  # two apps apart: Traktor's, marked
        Track(absolute_path="/g.wav", key_djay="7B", **own),  # apart, CrateMind sure: its own
        Track(absolute_path="/h.wav", key_keynet="A minor", key_analyzed="Am"),  # CrateMind and KeyNet agree
    ]
    db.add_all(tracks)
    db.commit()
    with export_csv(db, tracks, tmp_path / "t.csv").open(encoding="utf-8-sig", newline="") as handle:
        sources = [row["Πηγή key"] for row in csv.DictReader(handle, delimiter=";")]
    assert sources == ["analyzed", "djay", "traktor", "analyzed+djay", "analyzed+djay+traktor", "traktor", "analyzed",
                       "analyzed+keynet"]


def test_a_dj_set_report_names_each_tracks_role_and_energy_band(tmp_path):
    """In the DJ profile (`dj` given) a line ends with the role in Greek (an older role too; a word the app does not
    know as stored) and the energy band's name, each only when rated; without `dj` (therapy) the lines are as
    before."""
    tracks = [Track(id=i, absolute_path=f"/{i}.wav", artist="Act", title=f"T{i}", duration=60) for i in range(1, 8)]
    dj = {
        1: TrackDJProfile(track_id=1, set_role="opener", energy=8),
        2: TrackDJProfile(track_id=2, set_role="peak", energy=0),  # an older role; a stored 0 is the lowest band
        3: TrackDJProfile(track_id=3, set_role="bridge, reset"),
        4: TrackDJProfile(track_id=4, energy=10),
        5: TrackDJProfile(track_id=5, darkness=9),  # rated, but no role and no energy
        6: None,  # no profile row
        7: TrackDJProfile(track_id=7, set_role="builder, mystery"),  # an older role and a word no list knows
    }
    lines = export_markdown(DJSet(title="Set"), tracks, tmp_path / "s.md", dj=dj).read_text("utf-8").splitlines()[4:]
    assert [line.split(" (1:00)")[1] for line in lines] == [
        " — Ρόλος: άνοιγμα — Ενέργεια: ώθηση", " — Ρόλος: κορύφωση — Ενέργεια: ηρεμία", " — Ρόλος: γέφυρα, ανάσα",
        " — Ενέργεια: αιχμή", "", "", " — Ρόλος: χτίσιμο, mystery"]
    therapy = export_markdown(DJSet(title="Set"), tracks, tmp_path / "t.md").read_text("utf-8").splitlines()[4:]
    assert all(line.endswith("(1:00)") for line in therapy)


def test_the_reports_role_and_band_words_are_the_apps():
    """ROLE_LABEL, OLD_ROLE_LABEL and ENERGY_BAND_NAMES in taste_profile.py are twins of ROLE_LABEL, OLD_ROLE_LABEL
    and BANDS.energy in lib/tasteProfile.ts."""
    source = (FRONTEND / "tasteProfile.ts").read_text(encoding="utf-8")
    roles = re.search(r"export const ROLE_LABEL: Record<RoleValue, string> = \{(.*?)\n\};", source, re.S)
    assert roles, "ROLE_LABEL not found in tasteProfile.ts"
    assert dict(re.findall(r"^\s*(\w+): \"([^\"]+)\",", roles.group(1), re.M)) == ROLE_LABEL
    old = re.search(r"export const OLD_ROLE_LABEL: Record<OldRoleValue, string> = \{(.*?)\n\};", source, re.S)
    assert old, "OLD_ROLE_LABEL not found in tasteProfile.ts"
    assert dict(re.findall(r"^\s*(\w+): \"([^\"]+)\",", old.group(1), re.M)) == OLD_ROLE_LABEL
    energy = re.search(r"\n  energy: \[(.*?)\n  \],", source, re.S)
    assert energy, "BANDS.energy not found in tasteProfile.ts"
    assert tuple(re.findall(r'\{ name: "([^"]+)"', energy.group(1))) == ENERGY_BAND_NAMES


def test_the_set_report_marks_an_uncertain_key(tmp_path):
    """«?» after the key exactly when the app shows it with the uncertain mark (`musical_key.resolve_key`): an
    unsure key of CrateMind's own alone, or two apps that differ. A tag or a hand key never carries it."""
    calibrated = next(iter(CALIBRATED_KEY_METHODS))
    tracks = [
        Track(id=1, absolute_path="/a.wav", artist="Act", title="Unsure", key_analyzed="5A",
              key_analyzed_confidence=0.5, key_analyzed_method=calibrated),
        Track(id=2, absolute_path="/b.wav", artist="Act", title="Sure", key_analyzed="5A",
              key_analyzed_confidence=0.9, key_analyzed_method=calibrated),
        Track(id=3, absolute_path="/c.wav", artist="Act", title="Apart", key_djay="5A", key_traktor="7B"),
        Track(id=4, absolute_path="/d.wav", artist="Act", title="Tag", key_text="5A", key_djay="7B"),
        Track(id=5, absolute_path="/e.wav", artist="Act", title="Hand", key_manual="5A", key_djay="7B",
              key_traktor="9B"),
    ]
    text = export_markdown(DJSet(title="Set"), tracks, tmp_path / "s.md").read_text("utf-8")
    assert [line.rsplit(" — ", 1)[1] for line in text.splitlines()[4:]] == ["5A?", "5A", "7B?", "5A", "5A"]
