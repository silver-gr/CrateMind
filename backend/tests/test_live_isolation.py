"""The proof that the split holds: what a music service answers stays in the live cache and in the page's answers, and
reaches no database, file, backup, export, archive, AI model, log or error (plan §9). One word is planted in everything
a service or a sign-in can hold, and then looked for everywhere else. The library is a real dataset made for the test."""
import ast
import json
import logging
import re
import shutil
import sqlite3
import zipfile
from contextlib import closing
from pathlib import Path

import pytest
from sqlmodel import Session

import app.db as dbmod
from app.library_exchange import operations as exchange
from app.models import Track
from app.services import artist_genre_research, backup, canonical_library, llm_client, names_store, restore
from app.services.active_dataset import resolve_active_dataset
from app.services.streaming_sync import oauth
from tests.conftest import make_wav
from tests.live_service import App
from tests.test_identity_activation import _launch
from tests.test_mix_debrief import enable_written, preview, record_session, set_tags

WORD = "zqxmark"                     # in ids, titles, channels, addresses, names, and in the bodies of failures
SERVICES = ("youtube", "spotify")    # each is used in every manner, and what holds for one holds for the other
HIDDEN = "zqxhidden"                 # in the secret, the code and the tokens: these are not even in the cache


def found_in(path: Path, words=(WORD, HIDDEN)) -> list[str]:
    """Where under `path` one of the words stands, in any case, also as UTF-16 and inside an archive's members."""
    def holds(content: bytes) -> bool:
        content = content.lower()
        return any(word.encode(coding) in content for word in words for coding in ("utf-8", "utf-16-le", "utf-16-be"))

    places = []
    for file in [path] if path.is_file() else sorted(file for file in path.rglob("*") if file.is_file()):
        if holds(str(file.relative_to(path.parent)).encode()) or holds(file.read_bytes()):
            places.append(str(file))
        if zipfile.is_zipfile(file):
            with zipfile.ZipFile(file) as archive:
                places += [f"{file}!{name}" for name in archive.namelist() if holds(name.encode()) or holds(archive.read(name))]
    return places


def every_row(database: Path) -> dict[str, list[str]]:
    """Every row of every table, the search index and its shadow tables included."""
    with closing(sqlite3.connect(database)) as db:
        tables = [name for name, in db.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")]
        return {name: sorted(map(repr, db.execute(f'SELECT * FROM "{name}"'))) for name in tables}


class Dataset(App):
    """The desktop app on a dataset folder, as it is installed: databases in a generation, the cache beside them."""

    def __init__(self, folder, monkeypatch):
        exchange.initialize_empty(folder)
        super().__init__(folder, monkeypatch)

    def launch(self):
        self._running = _launch(self.patch, self.folder)
        self.client = self._running.__enter__()
        return self

    def databases(self):
        dataset = resolve_active_dataset(self.folder)
        return [path for path in (dataset.catalog_path, dataset.identity_path) if path]


@pytest.fixture
def planted(tmp_path, monkeypatch, caplog, capfd):
    """A library of four tracks with a set and a recorded mix, «Πηγές» activated; two services full of the word."""
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.WARNING, "httpx2")   # the test's own client writes each address it asks for
    monkeypatch.setattr(names_store, "request_run", lambda *_values, **_more: True)
    made, music = Dataset(tmp_path / "app-data", monkeypatch), str(tmp_path / "music")
    # His music folder, as Settings would write it.
    folder, config = {"root_key": "library", "logical_prefix": music, "logical_flavor": "posix"}, made.folder / "desktop-config.json"
    config.write_text(json.dumps({"version": 1, "revision": "made-up", "library_roots": [{**folder, "local_prefix": music, "enabled": True}]}))
    state = resolve_active_dataset(made.folder).exchange_state_path
    state.write_text(json.dumps({**json.loads(state.read_text()), "logical_roots": [folder]}))
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(config))
    made.launch()
    record_session(made.client)
    with Session(dbmod.get_engine()) as session:
        for n, (artist, title) in enumerate((("Nova", "Horizon"), ("Zed", "Moon Garden")), 3):
            file = make_wav(tmp_path / "music" / f"{artist} - {title}.wav", freq_seed=n)
            session.add(Track(id=n, absolute_path=str(file), file_name=file.name, artist=artist, title=title, duration=300.0 + n))
        session.commit()
        for n, (artist, title) in enumerate((("Fixture", "Pulse"), ("Vega", "Night Owl")), 1):
            track = session.get(Track, n)
            track.artist, track.title, track.duration = artist, title, 433.0 + n
            session.add(track)
        session.commit()
    set_tags(1, "Fixture", "Pulse")   # the names in the recorded mix, which its written report may send
    made.set = made.client.post("/api/sets", json={"title": "Σετ"}).json()["id"]
    for n in (3, 4):
        assert made.client.post(f"/api/sets/{made.set}/tracks", json={"track_id": n}).is_success
    assert made.client.post("/api/identity/activate").json()["activated"] is True

    s, other = made.service, made.spotify
    s.channel = {"id": f"UC-{WORD}", "title": f"{WORD} channel"}
    other.user = {"account_id": f"acc-{WORD}", "display_name": f"{WORD} listener", "id": WORD}
    for fake in (s, other):
        fake.grant.update(access_token=f"access-{HIDDEN}", refresh_token=f"refresh-{HIDDEN}")
    songs = ("Fixture", "Pulse", 434), ("Nova", "Horizon", 303), ("Zed", "Moon Garden", 304), ("Quite", "Elsewhere", 200)
    for n, (artist, title, seconds) in enumerate(songs, 1):
        s.videos[f"{WORD}video{n}"] = {"title": f"{artist} - {title} | {WORD} label", "uploader": f"{WORD} uploader", "category": "10",
                                       "duration": f"PT{seconds}S", "description": f"{WORD} description"}
        other.tracks[f"{WORD}track{n}"] = other.tracks.pop(other.track(
            n, title, artist, f"{WORD} guest", seconds=seconds, isrc=WORD, album=f"{WORD} album", id=f"{WORD}track{n}", uri=f"spotify:track:{WORD}",
            external_urls={"spotify": f"https://open.spotify.com/track/{WORD}"}, linked_from={"id": f"{WORD}original{n}"}))
    s.playlists[f"PL{WORD}"] = {"title": f"{WORD} list", "etag": f"{WORD}-etag", "entries": list(s.videos)}
    s.liked = [f"{WORD}video1"]
    other.playlists[f"SP{WORD}"] = {"name": f"{WORD} list", "snapshot": f"{WORD}-snapshot", "owner": WORD, "entries": [*other.tracks, "local", None]}
    other.liked = [f"{WORD}track1"]
    made.errors = []      # the text of every refused request
    real = made.client.request

    def request(method, url, **more):
        answer = real(method, url, **more)
        if answer.status_code >= 400:
            made.errors.append(answer.text)
        return answer
    made.client.request = request
    yield made
    made.quit()


def begin(app, service):
    """A sign-in up to the browser. What only exists for a moment (`state`, the address) is looked for as well."""
    begun = app.begin(service, client=f"{WORD}-client", secret=f"{HIDDEN}-secret")
    assert WORD in begun["authorize_url"]
    app.states = [*getattr(app, "states", []), re.search(r"state=([\w-]+)", begun["authorize_url"])[1]]
    return begun


def use_everything(app):
    """Both services in every manner, his answers and the track card among them, and every kind of refused request with
    the word in it."""
    for use in (connect_and_pull, fail):
        for number, service in enumerate(SERVICES):
            use(app, service, app.services[service], number)
        app.clock.now += 21 * 86400 if use is connect_and_pull else 0   # everything is read again
    paths = [(f"/{service}/pull", body) for service in SERVICES for body in ({"likes": WORD}, {})]
    refused = [("/answers", {"item": WORD, "entity_id": WORD, "decision": WORD}), ("/answers", {"item": 1, "entity_id": WORD, "decision": "same"})]
    for path, body in (*refused, ("/connect", {"service": WORD, "client_id": WORD, "client_secret": HIDDEN, "consent": True}), ("/connect", {"client_secret": [HIDDEN]}),
                       *paths, (f"/{WORD}/pull", {}), (f"/{WORD}/disconnect", {}), ("/stop", {"run": [WORD]})):
        assert app.client.post("/api/streaming/live" + path, json=body).status_code >= 400
    assert app.client.post("/api/streaming/live/connect", content=f'{{"{HIDDEN}').status_code == 422
    for query in (f"list={WORD}", f"service={WORD}", f"list=99999&q={WORD}"):
        assert app.client.get(f"/api/streaming/live/items?{query}").status_code == 404
    assert app.client.get(f"/api/streaming/live/{WORD}").status_code == 404


def connect_and_pull(app, service, fake, number):
    """Refused sign-ins, one that works, and a pull with its comparison."""
    noise = {"error": WORD, "error_description": WORD, "message": HIDDEN}
    for answer in ((400, noise), (200, {"access_token": f"{HIDDEN}\nX: y"}), RuntimeError(HIDDEN), (500, HIDDEN.encode())):
        fake.instead["token"] = [answer]
        begun = begin(app, service)
        app.back(begun, code=f"code-{HIDDEN}")
        app.attempt(begun, "failed")
    app.back(begin(app, service), error=WORD)
    begun = begin(app, service)
    app.back(begun, code=f"code-{HIDDEN}")
    app.attempt(begun, "done")
    assert app.pull(service)["services"][number]["reason"] == "done"
    everything = app.get("/lists")["services"][number]["all"]
    assert (everything["total"], everything["have"], everything["not_found"]) == (4, 3, 1)   # so there is something to leak
    assert app.get("/items", service=service, q=WORD)["total"] == 4
    # He answers about two tracks, and a password store that is not there refuses the first try.
    items = {item["duration_ms"]: item for item in app.get("/items", service=service)["items"]}
    for seconds, entity, decision in ((434, "local:1", "same"), (200, "local:2", "different")):
        said = {"item": items[seconds * 1000]["item"], "entity_id": entity, "decision": decision}
        app.vault.refuse = {"get"}
        assert app.post("/answers", said, 409)["code"] == "store_unavailable"
        app.vault.refuse = set()
        assert WORD in json.dumps(app.post("/answers", said, 200))
    assert app.vault.names().count(f"{service}/answers") == 1
    # The card of the first one names his lists, beside what the rest of the app knows of it.
    card = app.client.get("/api/tracks/1").json()
    line = card.pop("live")[number]
    assert line["liked"] and WORD in line["url"] and line["lists"] == [f"{WORD} list"] and WORD not in json.dumps(card)


def fail(app, service, fake, number):
    """Pulls that fail in every manner."""
    for answer, reason in ((fake.refusal(418, WORD), "unknown"), (fake.refusal(500, WORD), "down"), ((200, {"items": [{"id": WORD}]}), "unknown"),
                           (RuntimeError(f"{WORD} {HIDDEN}"), "stopped")):
        fake.instead[fake.holds] = [answer] * 4
        assert app.pull(service)["services"][number]["reason"] == reason
        fake.instead.clear()
    fake.instead[fake.whose] = [fake.refusal(*fake.used_up)]
    assert app.pull(service)["services"][number]["reason"] == "quota"


def outside_the_cache(app, root=None) -> list[str]:
    root = root or app.folder
    return [place for place in found_in(root) if not Path(place).name.startswith("streaming.sqlite")]


def said(app, caplog, capfd) -> str:
    out, err = capfd.readouterr()
    return " ".join((caplog.text, out, err, *app.errors)).lower()


def test_the_databases_and_the_folder_are_as_before(planted, caplog, capfd):
    before = {path: every_row(path) for path in planted.databases()}
    assert len(before) == 2 and any("track_search" in rows for rows in before.values())
    use_everything(planted)
    assert {path: every_row(path) for path in planted.databases()} == before
    # The word is in the cache, or this test would prove nothing; what is hidden is not even there.
    planted.store.sweep()
    cache = planted.folder / "cache" / "streaming.sqlite"
    assert found_in(cache, (WORD,)) and outside_the_cache(planted) == []
    assert found_in(planted.folder, (HIDDEN, *map(str.lower, planted.states))) == []
    text = said(planted, caplog, capfd)
    assert planted.errors and "runtimeerror" in text   # it does speak, of counts and types
    assert all(f"live pull: service={service}" in text for service in SERVICES)
    assert not [word for word in (WORD, HIDDEN, *map(str.lower, planted.states)) if word in text]
    # After a disconnect it is not in the cache either.
    for service in SERVICES:
        planted.post(f"/{service}/disconnect")
    planted.settle(oauth.CLEAN_UP_THREAD)
    assert found_in(planted.folder) == [] and planted.vault.kept == {}
    assert not any(word in said(planted, caplog, capfd) for word in (WORD, HIDDEN))


def test_a_review_backups_exports_and_archives_carry_nothing(planted, tmp_path, caplog, capfd):
    use_everything(planted)
    client, exports = planted.client, resolve_active_dataset(planted.folder).exports_path
    catalog, identity = planted.databases()
    # He decides about the metadata of a matched track: the whole of what is shown of it is written down.
    with canonical_library.connect(identity) as db:
        canonical_library.review(db, canonical_library.detail(db, "local:1")["recording_id"], "keep_local")
        db.commit()
        assert db.execute("SELECT count(*) FROM canonical_events WHERE before_json LIKE '%Pulse%'").fetchone()[0]
    card = client.get("/api/tracks/1").json()
    assert card["track"]["title"] == "Pulse" and [line["service"] for line in card["live"]] == list(SERVICES)
    for path, body in (("csv", {"all_tracks": True}), ("m3u", {"track_ids": [3, 4]}), ("markdown", {"set_id": planted.set}), ("json-backup", {}),
                       ("rekordbox", {"all_sets": True})):
        answer = client.post(f"/api/export/{path}", json=body)
        assert answer.is_success and Path(answer.json()["path"]).stat().st_size, answer.text
    assert len([file for file in exports.iterdir() if file.is_file()]) >= 5
    bundle = backup.create_backup(catalog, planted.folder / "backups", identity_path=identity, keep=None, reuse=False, origin="launch")
    assert {"catalog.sqlite", "identity.sqlite"} <= {file.name for file in bundle.iterdir()}
    planted.quit()
    archive = exchange.export_exchange(planted.folder, tmp_path / "out.cmexchange").path
    assert zipfile.is_zipfile(archive) and found_in(archive) == [] and outside_the_cache(planted) == []
    # What another computer gets of it, and what this one has after a restore.
    other = tmp_path / "other"
    exchange.apply_import(exchange.prepare_import(archive, other), other)
    assert found_in(other) == [] and not (other / "cache" / "streaming.sqlite").exists()
    restore.request(planted.folder, bundle.name)
    assert restore.carry_out_pending(planted.folder)["ok"] is True
    assert outside_the_cache(planted) == [] and found_in(tmp_path / "music") == []
    assert not any(word in said(planted, caplog, capfd) for word in (WORD, HIDDEN))
    # After the restore the library is another file: the old marks are not shown over it.
    planted.launch()
    lists = planted.get("/lists")
    assert lists["compare"] == "other_library" and [row["all"]["have"] for row in lists["services"]] == [None, None]
    planted.idle()
    assert [row["all"]["have"] for row in planted.get("/lists")["services"]] == [3, 3]
    assert len(planted.client.get("/api/tracks/1").json()["live"]) == 2


def test_nothing_is_told_to_an_ai_model(planted, monkeypatch):
    use_everything(planted)
    told = []

    def model(system, user, schema):
        told.append((system, user, json.dumps(schema)))
        raise llm_client.LLMClientError("made up")
    monkeypatch.setattr(llm_client, "research_json", model)
    with pytest.raises(llm_client.LLMClientError):
        artist_genre_research.research_artist({"id": 1, "canonical_name": "Fixture", "track_count": 1, "titles": ["Pulse"]})
    enable_written(planted.client)
    written = preview(planted.client)
    assert written.is_success, written.text
    assert "Pulse" in written.json()["body"] and "Fixture" in told[0][1]   # both speak of the matched track
    assert not any(word in (written.text + repr(told)).lower() for word in (WORD, HIDDEN))


# --- Who may know of it -----------------------------------------------------------------------------------------------

BACKEND = Path(__file__).resolve().parents[1]
LIVE = re.compile(r"app\.(services\.streaming_sync\.(live_\w+|youtube|spotify|oauth|keychain|loopback)|api\.streaming_live)")
ALLOWED = {   # who of the rest of the app imports which live modules
    "app.app_factory": {"app.api.streaming_live", "app.services.streaming_sync.live_run"},     # mounts, launches and ends it
    "app.desktop_runtime.bootstrap": {"app.services.streaming_sync.keychain"},                 # the self-test of a packaged app
    "app.services.provider_resolution": {"app.services.streaming_sync.live_card"},             # the track card
}


def imported(module: str, tree: ast.AST, package: bool) -> set[str]:
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            parts = module.split(".")
            base = parts[:len(parts) - node.level + package] if node.level else []
            source = ".".join([*base, *([node.module] if node.module else [])])
            names |= {source, *(f"{source}.{alias.name}" for alias in node.names)}
    return names


def test_no_module_outside_the_live_set_imports_one_of_it():
    found, live = {}, set()
    for file in sorted((BACKEND / "app").rglob("*.py")):
        module = ".".join(file.relative_to(BACKEND).with_suffix("").parts)
        package = module.endswith(".__init__")
        module = module.removesuffix(".__init__")
        text = file.read_text(encoding="utf-8")
        if LIVE.fullmatch(module):
            live.add(module)
            continue
        names = {LIVE.match(name)[0] for name in imported(module, ast.parse(text), package) if LIVE.match(name)}
        if names:
            found[module] = names
        assert not re.search(r"import_module|__import__", text) or module == "app.services.names", module   # no way round it
    assert found == ALLOWED
    assert {"app.api.streaming_live", *(f"app.services.streaming_sync.{name}" for name in (
        "keychain", "live_card", "live_http", "live_match", "live_pull", "live_run", "live_shapes", "live_store", "live_view", "loopback", "oauth", "spotify",
        "youtube"))} == live


def test_the_look_itself_finds_what_is_there(tmp_path):
    """Each manner in which the word could hide, so that an empty answer above means something."""
    (tmp_path / "a.txt").write_text("a ZQXMARK b")
    (tmp_path / "b.bin").write_bytes(b"\0" + WORD.encode("utf-16-le"))
    (tmp_path / f"{WORD}.txt").write_text("")
    with zipfile.ZipFile(tmp_path / "c.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("inside.txt", WORD * 100)
    with closing(sqlite3.connect(tmp_path / "d.sqlite")) as db, db:
        db.execute("CREATE VIRTUAL TABLE words USING fts5(text)")
        db.execute("INSERT INTO words VALUES(?)", (WORD,))
    assert len(found_in(tmp_path)) == 5
    shutil.rmtree(tmp_path)
