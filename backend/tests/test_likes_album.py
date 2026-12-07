"""The Likes-download provenance bonus reads its album from a local setting, never from the tree (Q40; synthetic only)."""
import os

import pytest

from app.config import get_settings
from app.services.identity_matching import normalized_item, score_candidate

ALBUM = 'Likes of Test Listener'


def item(id, service='local', **kwargs):
    return normalized_item({'id': id, 'service': service, 'title': 'Moon Garden', 'artist': 'Alpha & Beta',
                            'duration_ms': 360000, 'kind': 'track', **kwargs})


@pytest.fixture
def likes(monkeypatch):
    def set_album(value):
        if value is None:
            monkeypatch.delenv('CRATEMIND_LIKES_ALBUM', raising=False)
        else:
            monkeypatch.setenv('CRATEMIND_LIKES_ALBUM', value)
        get_settings.cache_clear()
    yield set_album
    get_settings.cache_clear()


def bonus(left, right):
    return score_candidate(left, right)['evidence']['provenance_bonus']


def test_no_setting_gives_no_bonus(likes):
    likes(None)
    assert get_settings().likes_album == ''
    assert bonus(item('local:1', album=ALBUM), item('soundcloud:tracks:1', 'soundcloud')) == 0.0


def test_the_set_album_gives_the_bonus_against_soundcloud_only_and_exactly(likes):
    likes(ALBUM)
    local, sc = item('local:1', album=ALBUM), item('soundcloud:tracks:1', 'soundcloud')
    assert bonus(local, sc) == bonus(sc, local) == 2.0
    with_bonus, without = score_candidate(local, sc), score_candidate(item('local:1'), sc)
    assert with_bonus['score'] == pytest.approx(min(99.0, without['score'] + 2.0))
    assert bonus(local, item('spotify:track:1', 'spotify')) == 0.0  # another provider
    assert bonus(item('local:1', album=ALBUM + ' (2024)'), sc) == 0.0  # exact text, as before
    assert bonus(item('local:1', album=ALBUM.lower()), sc) == 0.0
    assert bonus(item('local:1', album='Rumble'), sc) == 0.0


def test_desktop_passes_the_config_key_to_the_backend(tmp_path):
    """The desktop backend reads no .env and drops every CRATEMIND_* variable: desktop-config.json carries it."""
    import json
    from app.desktop_runtime.config import configure_environment, resolve_desktop_paths
    (tmp_path / 'resources').mkdir()
    init = {'paths': {'app_data': str(tmp_path / 'app-data'), 'resources': str(tmp_path / 'resources')}, 'tools': {}}
    saved = dict(os.environ)
    try:
        paths = resolve_desktop_paths(init)
        os.environ['CRATEMIND_LIKES_ALBUM'] = 'inherited'
        configure_environment(init, paths)
        assert 'CRATEMIND_LIKES_ALBUM' not in os.environ  # no key: nothing, and nothing inherited
        config = json.loads(paths.config.read_text())
        paths.config.write_text(json.dumps({**config, 'likes_album': ALBUM}))
        configure_environment(init, paths)
        assert os.environ['CRATEMIND_LIKES_ALBUM'] == ALBUM
        assert json.loads(paths.config.read_text())['likes_album'] == ALBUM  # the rewrite keeps the key
    finally:
        os.environ.clear()
        os.environ.update(saved)
        get_settings.cache_clear()
