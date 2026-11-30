"""The band functions against the vectors their frontend twin is fed too
(frontend/tests/tasteProfile.test.ts reads the same JSON file)."""
import json
from pathlib import Path

import pytest

from app.services import taste_profile

VECTORS = json.loads((Path(__file__).parent / "taste_profile_vectors.json").read_text(encoding="utf-8"))


def test_the_vectors_cover_every_scale():
    assert set(VECTORS["bands"]) == set(taste_profile.BAND_SCALES)


@pytest.mark.parametrize("scale", taste_profile.BAND_SCALES)
def test_a_stored_value_reads_in_its_band(scale):
    read = VECTORS["bands"][scale]["read"]
    assert set(read) == {"null", *(str(n) for n in range(11))}
    for key, band in read.items():
        value = None if key == "null" else int(key)
        assert taste_profile.band_of(scale, value) == band, (scale, key)


@pytest.mark.parametrize("scale", taste_profile.BAND_SCALES)
def test_a_press_stores_the_bands_value(scale):
    values = VECTORS["bands"][scale]["values"]
    assert [taste_profile.band_value(scale, band) for band in range(1, len(values) + 1)] == values
    for band in range(1, len(values) + 1):
        assert taste_profile.band_of(scale, taste_profile.band_value(scale, band)) == band
    for band in (0, len(values) + 1):
        with pytest.raises(ValueError):
            taste_profile.band_value(scale, band)


def test_values_outside_the_scale_read_in_the_end_bands():
    assert taste_profile.band_of("energy", -3) == 1
    assert taste_profile.band_of("energy", 14) == 5
    assert taste_profile.band_of("melody", 14) == 3


def test_the_word_lists_are_the_shared_ones():
    assert list(taste_profile.STATUS_VALUES) == VECTORS["statuses"]
    assert list(taste_profile.ROLE_VALUES) == VECTORS["roles"]
    assert list(taste_profile.OLD_ROLE_VALUES) == VECTORS["old_roles"]
    assert list(taste_profile.VOICE_VALUES) == VECTORS["voices"]
    assert list(taste_profile.FLOOR_RISK_VALUES) == VECTORS["floor_risk_values"]


def test_search_reads_the_same_status_list():
    from app.services import search

    assert search._STATUS_VALUES == set(taste_profile.STATUS_VALUES)


def test_role_parts_splits_a_stored_list():
    assert taste_profile.role_parts(None) == []
    assert taste_profile.role_parts("") == []
    assert taste_profile.role_parts(" bridge , opener,") == ["bridge", "opener"]


def test_floor_risk_follows_the_shared_vectors():
    from app.models import TrackDJProfile

    assert taste_profile.RISK_WEIRDNESS_MIN == VECTORS["risk_weirdness_min"]
    assert len(VECTORS["floor_risk"]) >= 7
    for row in VECTORS["floor_risk"]:
        prof = TrackDJProfile(track_id=1, crowd_risk=row["crowd_risk"], weirdness=row["weirdness"])
        assert taste_profile.floor_risk(prof) is row["risky"], row
    assert taste_profile.floor_risk(None) is False
