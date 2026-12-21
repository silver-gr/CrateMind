"""Hand-made deck observations and isolated local bundles only."""
from __future__ import annotations

import json

import pytest

from app.config import get_settings
from app.library_exchange import operations
from app.services import backup, mix_backup, mix_log, restore
from app.services.active_dataset import resolve_active_dataset

URL = "/api/mix-debrief"
RUN = "1" * 32


def frame(t, a=None, b=None):
    return dict(t=t, clock=t / 1000, sync=None, fold=None, cross=0, curve="smooth", master=1, a=a, b=b)


def batch(first=0, t=1000, **kwargs):
    return dict(run=RUN, first=first, frames=[frame(t)], contexts=[], links=[], **kwargs)


def test_append_and_loss(client):
    folder = mix_log.home(get_settings().db_file)
    assert not folder.exists()
    assert client.post(URL + "/samples", json={**batch(), "run": "../bad"}).status_code == 422
    assert not folder.exists()
    post = lambda b: client.post(URL + "/samples", json=b)
    assert post(batch()).json() == {"log": RUN, "next": 1}
    mix_log._cache.clear()  # a lost first reply and process restart
    assert post(batch()).json()["next"] == 1
    assert post(batch(1, 1050, lost="post")).json()["next"] == 2
    assert post(batch(4, 1200, lost="queue", log=RUN)).json()["next"] == 5
    assert post(batch(2, 1100, log=RUN)).status_code == 409
    path = mix_log.log_path(folder, RUN)
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    assert [r["seq"] for r in rows if r["kind"] == "sample"] == [0, 1, 4]
    assert [(r["reason"], r["count"]) for r in rows if r["kind"] == "gap"] == [("queue", 2)]
    with path.open("ab") as f:
        f.write(b'{"kind":"sa')
    assert post(batch(5, 1250, log=RUN, closed=True)).is_success
    assert list(mix_log.records(path, path.stat().st_size))[-1]["closed"]
    assert b'"reason":"damaged"' in path.read_bytes()


def test_log_only_changes_and_legacy_restore(tmp_path, monkeypatch):
    root = tmp_path / "synthetic"
    dataset = operations.initialize_empty(root)
    catalog = dataset.catalog_path
    folder = mix_log.home(catalog)
    def keep():
        return backup.create_backup(catalog, root / "backups", identity_path=dataset.identity_path,
                                    origin="removal", keep=None)
    legacy = keep()
    assert not folder.exists()
    path = mix_log.log_path(folder, RUN)
    path.parent.mkdir(parents=True)
    path.write_text('{"v":1}\n')
    first = keep()
    assert first != legacy and first == keep()
    path.write_text('{"v":1}\n{"v":1}\n')
    full = keep()
    assert first != full
    external = backup.create_backup(catalog, root / "other", identity_path=dataset.identity_path)
    assert mix_backup.MEMBER not in backup.verify_backup(external)
    path.unlink()
    assert mix_backup.MEMBER not in backup.verify_backup(keep())
    restore.request(root, full.name)
    original = mix_backup.recover
    with monkeypatch.context() as m:
        m.setattr(mix_backup, "recover", lambda d: (_ for _ in ()).throw(OSError("busy")))
        assert restore.carry_out_pending(root)["ok"]
    restore.clear_outcome(root)
    assert mix_backup.recover is original
    assert (resolve_active_dataset(root).generation_dir / mix_backup.MARKER).exists()
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text().count("\n") == 2
    path.write_text("newer\n")
    restore.request(root, first.name)
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text() == "newer\n"
    restore.request(root, legacy.name)
    assert restore.carry_out_pending(root)["ok"]
    assert path.read_text() == "newer\n"


def test_invalid_backup_paths_and_companion_failures(tmp_path, monkeypatch):
    dataset = operations.initialize_empty(tmp_path / "app")
    catalog = dataset.catalog_path
    folder = mix_log.home(catalog)
    path = mix_log.log_path(folder, RUN)
    path.parent.mkdir(parents=True)
    path.write_text("synthetic\n")
    root = tmp_path / "copies"
    kept = backup.create_backup(catalog, root, origin="launch")
    (kept / mix_backup.MEMBER / (RUN + ".jsonl")).write_text("different\n")
    with pytest.raises(ValueError):
        backup.verify_backup(kept)
    with pytest.raises(ValueError):
        mix_log.log_path(folder, "../bad")
    monkeypatch.setattr(mix_backup, "snapshot", lambda *_: (_ for _ in ()).throw(OSError("unreadable")))
    timings = {}
    new = backup.create_backup(catalog, root, origin="launch", keep=1, timings=timings)
    assert backup.verify_backup(new)["mix_incomplete"] and timings["backup_warning"]
    assert kept.is_dir()


def context(side, track, **overrides):
    grid = dict(source="cratemind", confidence=.9, bpm=120, anchor=0, down=0, override=None, beats=None,
                bar_trusted=True, phrases=[0, 32, 64])
    return dict(ref=track, deck=side, token=1, track=track, title="Pulse", artist="Fixture",
                bpm=120, grid=grid, key="8A", uncertain=False) | overrides


def channel(ref, pos, **overrides):
    return dict(ref=ref, playing=True, engine=True, pos=pos, beat=pos * 2, period=.5, phase_ok=True,
                rate=1, lock=False, shift=0, loop=None, landing=None, latency=0, pure=False, gain=1,
                volume=1, trim=0, pitch=0, eq=[0, 0, 0], filter=0, auto=[1, 0, 0, 0, 0]) | overrides


def overlap(ms=4000, delay=.010):
    rows = []
    for t in range(-50, ms + 50, 50):
        a = channel(1, 15 + t/1000, gain=0 if t == ms else 1)
        b = channel(2, 1 + t/1000 - delay, gain=0 if t < 0 else .01)
        rows.append(frame(100000+t, a, b) | dict(webkit=True, hz=44100))
    return rows


def score(frames, contexts=None):
    from app.services.mix_score import transitions
    ctx = contexts or [context("A", 1), context("B", 2)]
    events = [r | dict(run=RUN, kind="context") for r in ctx]
    events += [dict(kind="sample", run=RUN) | f for f in frames]
    return transitions(iter(events))


def test_measured_handover_with_partial_sync_eq_pitch_and_key():
    frames = overlap()
    for f in frames:
        if f["t"] >= 102000:
            f.update(sync="B", fold=1)
            f["a"]["eq"][0] = -4
            f["a"]["filter"] = .1
            f["b"]["rate"] = 1.01
        f["b"].update(lock=True, shift=1)
    rows, gaps = score(frames)
    assert len(rows) == 1 and not gaps
    row = rows[0]
    m = row["metrics"]
    assert row["reference"] == "a"
    assert (row["start"], row["end"]) == (100000, 104000)
    assert (m["bars"], m["low"], m["sync"]) == (2, 1, 50)
    assert (m["tempo_a"], m["tempo_b"]) == (0, 1)
    assert (m["offset"], m["drift"]) == (10, 0)
    assert (m["phrase_a_start"], m["phrase_a_end"]) == (-.5, 1.5)
    assert (m["bar_a_start"], m["bar_a_end"]) == (8.5, 10.5)
    assert row["decks"]["a"]["manual"] == ["LOW", "FILTER"]
    assert row["decks"]["b"]["keys"][0]["code"] == "3A"
    assert row["sync"] == ["B"]


def test_cut_boundaries_missing_evidence_and_unwrapped_drift():
    from app.services.mix_score import phase_summary, summary
    assert not score(overlap(50))[0]
    early = score(overlap(100))[0][0]
    assert early["metrics"]["drift"] is None
    frames = overlap()
    for f in frames:
        f["b"]["auto"][0] = 0
    assert not score(frames)[0]
    for reason in ("engine", "latency", "phase_ok", "webkit"):
        frames = overlap()
        for f in frames:
            if reason == "webkit":
                f["webkit"] = False
            else:
                f["b"][reason] = .005 if reason == "latency" else False
        row = score(frames)[0][0]
        assert row["metrics"]["offset"] is None and row["missing"]["offset"]
    assert summary([row, early])["medians"]["offset"] == {"n": 1, "value": 10}
    points = [(n * 50, .49 if n < 20 else -.49, 500) for n in range(40)]
    offset, drift, _ = phase_summary(points, 2000, None)
    assert abs(offset) == 250 and drift == 10


@pytest.mark.parametrize("hz", [44100, 48000])
@pytest.mark.parametrize("pure", ["neither", "a", "both", "changing"])
def test_the_beat_is_measured_at_both_rates_on_every_measured_path(hz, pure):
    from app.services import mix_score

    # Sync's small trims hand a deck back and forth between the direct path and the stretcher, so the flag may change.
    frames = overlap()
    for i, f in enumerate(frames):
        f["hz"] = hz
        f["a"].update(pure=pure in ("a", "both") or (pure == "changing" and i % 7 < 3), latency=.005)
        f["b"].update(pure=pure == "both", latency=.005)
    m = score(frames)[0][0]["metrics"]
    assert (m["offset"], m["drift"]) == (10, 0)
    # What was never measured keeps its own plain reason, one per cause.
    for change, why in (({"hz": 96000}, mix_score.NO_RATE), ({"webkit": False}, mix_score.NO_WEBKIT),
                        ({"clock": None}, mix_score.NO_ENGINE)):
        row = score([f | change for f in frames])[0][0]
        assert row["metrics"]["offset"] is None and row["missing"]["offset"] == why
    for change, why in (({"latency": 0}, mix_score.NO_LIMITER), ({"rate": 1.05}, mix_score.NO_TEMPO),
                        ({"engine": False}, mix_score.NO_ENGINE)):
        row = score([f | {"b": f["b"] | change} for f in frames])[0][0]
        assert row["metrics"]["offset"] is None and row["missing"]["offset"] == why


def with_holes(frames, every, hidden=None):
    """Keep one sample in `every`, with the hole the journal writes before each: a hidden window's slow timer."""
    kept = frames[::every]
    rows = []
    for before, f in zip([None, *kept], kept):
        if before:
            rows.append({"kind": "gap", "reason": "clock", "start": before["t"], "end": f["t"], "hidden": hidden})
        rows.append(f)
    return rows


def test_one_transition_across_holes_is_one_partial_row():
    from app.services.mix_score import INCOMPLETE

    # One reading a second for the whole overlap: it used to vanish, since no two readings stood together.
    frames = overlap(12000)
    for f in frames:
        f["a"]["gain"] = 0 if f["t"] >= 108000 else 1
        f["b"]["gain"] = 0 if f["t"] < 102000 else 1
    (row,), gaps = score(with_holes(frames, 20))
    assert len(gaps) == 12 and row["partial"] and row["reference"] == "a"
    assert 102000 <= row["start"] < 103000 and 107000 <= row["end"] < 108000
    assert row["metrics"]["bars"] is None and row["missing"]["bars"] == INCOMPLETE
    # A hole in the middle of a well-seen transition keeps both of its ends.
    frames = overlap()
    frames[40] = {"kind": "gap", "reason": "post", "count": 10}
    (row,), gaps = score(frames)
    assert len(gaps) == 1 and row["partial"]
    assert (row["start"], row["end"]) == (100000, 104000)
    m = row["metrics"]
    assert (m["bar_a_start"], m["bar_a_end"], m["phrase_a_start"]) == (8.5, 10.5, -.5)
    assert all(m[k] is None and row["missing"][k] == INCOMPLETE for k in ("bars", "low", "sync", "offset", "tempo_a"))
    # Another load after the hole is another transition.
    frames = overlap()
    for f in frames[41:]:
        f["b"]["ref"] = 3
    frames[40] = {"kind": "gap", "reason": "post", "count": 10}
    assert len(score(frames, [context("A", 1), context("B", 2), context("B", 3)])[0]) == 2


def test_holes_that_follow_each_other_are_one_span():
    from app.services.mix_score import gap_spans

    _, gaps = score(with_holes(overlap(60000), 20, hidden=True))
    late = dict(reason="clock", start=170000, end=170400, count=None, run=RUN, hidden=False)
    lost = dict(reason="post", start=None, end=171000, count=15, run=RUN, hidden=None)
    first, second, third = gap_spans([*(g | {"run": RUN} for g in gaps), late, lost])
    assert (first["start"], first["end"], first["holes"], first["hidden"]) == (99950, 159950, 60, True)
    assert second == late | {"holes": 1} and third == lost | {"holes": 1}


def test_the_journal_says_when_the_window_was_hidden(client):
    post = batch(closed=True)
    post["frames"] = [frame(t) | {"hidden": hidden} for t, hidden in ((1000, False), (2000, True), (3000, False))]
    assert client.post(URL+"/samples", json=post).is_success
    path = mix_log.log_path(mix_log.home(get_settings().db_file), RUN)
    rows = list(mix_log.records(path, path.stat().st_size))
    assert [r["hidden"] for r in rows if r["kind"] == "gap"] == [True, False]
    assert not any("hidden" in r for r in rows if r["kind"] == "sample")  # nothing more to store 20 times a second


def test_grid_and_key_uncertainty_loops_and_octave_fold():
    from app.services.mix_score import sounding_key
    ctx = [context("A", 1), context("B", 2, uncertain=True)]
    ctx[1]["grid"].update(confidence=.79, bar_trusted=False, phrases=[])
    bad = score(overlap(), ctx)[0][0]
    assert bad["relations"] == ["unknown"]
    for field in ("phrase_b_start", "bar_b_end", "offset", "drift"):
        assert bad["metrics"][field] is None and bad["missing"][field]
    assert bad["metrics"]["bars"] == 2
    frames = overlap()
    for f in frames:
        f.update(sync="B", fold=.5)
        f["b"].update(beat=f["b"]["beat"] * 2, period=.25)
        f["a"].update(loop=[15, 16], pos=15 + f["a"]["pos"] % 1)
    assert score(frames)[0][0]["metrics"]["offset"] == 10
    key = sounding_key(ctx[0], channel(1, 0, rate=2**(1.2/12)))
    assert key["code"] == "3A" and key["cents"] == 20


def record_session(client):
    from datetime import UTC, datetime, timedelta
    from sqlmodel import Session
    from app.db import get_engine
    from app.models import PlayEvent, Track

    start = datetime(2026, 1, 1, tzinfo=UTC)
    links = []
    with Session(get_engine()) as s:
        for i, deck in enumerate(("A", "B")):
            s.add(Track(id=i+1, absolute_path=f"/synthetic/{deck}.wav", file_name=f"{deck}.wav"))
            s.flush()
            at = start + timedelta(seconds=30 * i)
            s.add(PlayEvent(id=i+1, track_id=i+1, played_at=at, deck=deck,
                            ended_at=at+timedelta(seconds=33), played_seconds=33))
            links.append(dict(deck=deck, track=i+1, token=1, play=i+1, start=round(at.timestamp()*1000)))
        s.commit()
    samples = overlap(3000)
    for f in samples:
        f["t"] += links[1]["start"] - 100000
    response = client.post(URL+"/samples", json={"run": RUN, "frames": samples, "first": 0, "links": links,
        "contexts": [context("A", 1), context("B", 2)], "closed": True})
    assert response.is_success, response.text


def test_report_matches_members_and_reads_only_measured_reviews(client, monkeypatch):
    from app.services import recording_review as reviews
    record_session(client)
    monkeypatch.setattr(reviews, "recording_seconds", lambda *_: pytest.fail("unexpected probe"))
    assert client.get(URL+"/report/9").status_code == 404
    before = client.get(URL+"/report/2").json()
    assert before["rows"][0]["metrics"]["level"] is None
    assert before["rows"][0]["metrics"]["start"] == 30
    path = get_settings().output_path / "CrateMind-recording-2026-01-01_00-00.wav"
    path.write_bytes(b"synthetic stand-in")
    path.with_suffix(".json").write_text('{"started_at":"2026-01-01T00:00:00+00:00"}')
    reviews.keep(path, dict(method=reviews.METHOD, signature=reviews.signature(path), curve=[-14]*10 + [-12]*11,
        seconds=63, integrated_lufs=-13, loudness_range_lu=3, sample_peak_dbfs=-2, sample_rate=44100,
        true_peak_dbtp=-1, seconds_at_ceiling=0, seconds_clipped=0, seconds_over_ceiling=0,
        curve_step_s=3, silences=[], clips=[], pinned=[]))
    answer = client.get(URL+"/report/1").json()
    assert answer["rows"][0]["metrics"]["level"] == 2
    assert answer["recent"][0]["medians"]["level"] == {"value": 2, "n": 1}
    path.write_bytes(b"changed")
    assert client.get(URL+"/report/2").json()["rows"][0]["metrics"]["level"] is None
    assert client.post("/api/history/delete", json={"ids": [1]}).is_success
    assert client.get(URL+"/report/2").json()["summary"]["count"] == 1


def test_offsets_and_keys_match_the_decks():
    from pathlib import Path
    from app.services.mix_score import sounding_key

    for vec in json.loads((Path(__file__).parent / "fixtures/twins/mix_debrief.json").read_text()):
        frames = overlap(delay=vec["a"] - vec["b"])
        for f in frames:
            f.update(sync="A", fold=vec["foldA"])
            f["b"].update(beat=f["b"]["pos"] * vec["bpmB"] / 60, period=60 / vec["bpmB"])
        assert score(frames)[0][0]["metrics"]["offset"] == vec["lateMs"]
        info = context("A", 1, key=vec["key"])
        assert sounding_key(info, channel(1, 0, lock=True, shift=vec["shift"]))["code"] == vec["played"]


def test_history_availability_and_confirmed_delete(client):
    folder = mix_log.home(get_settings().db_file)
    assert client.get("/api/history").json()["plays"] == []
    assert client.get(URL+"/unlinked").json() == []
    assert not folder.exists()
    record_session(client)
    mix_log._cache.clear()  # cold launch reads the closed session's directory
    plays = client.get("/api/history?limit=1").json()["plays"]
    assert plays[0]["mix_logs"] == [RUN]
    original = client.get(URL+"/report/1").json()["logs"][0]
    target = URL + "/logs/" + RUN
    def remove(info):
        return client.request("DELETE", target, json={k:info[k] for k in ("revision", "sessions")})
    assert remove(original | {"revision":"stale"}).status_code == 409
    assert client.get(URL+"/unlinked").json() == []
    assert client.post("/api/history/delete", json={"ids":[1,2]}).is_success
    assert remove(original).status_code == 409
    detached, = client.get(URL+"/unlinked").json()
    assert detached["sessions"] == [] and detached["size"] > 0
    assert remove(detached).is_success
    assert not mix_log.log_path(folder, RUN).exists()
    assert client.post(URL+"/samples", json=batch()).status_code == 409


def test_removing_a_log_preserves_every_play(client):
    record_session(client)
    info = client.get(URL+"/report/2").json()["logs"][0]
    deletion = {k: info[k] for k in ("revision", "sessions")}
    assert client.request("DELETE", URL+"/logs/"+RUN, json=deletion).is_success
    plays = client.get("/api/history").json()["plays"]
    assert {p["id"] for p in plays} == {1, 2}
    assert not any("mix_logs" in p for p in plays)
    assert client.get(URL+"/report/1").status_code == 404


def test_linked_reports_split_and_share_delete_scope(client):
    from datetime import UTC, datetime, timedelta
    from sqlmodel import Session
    from app.db import get_engine
    from app.models import PlayEvent
    record_session(client)
    start = datetime(2026, 1, 1, tzinfo=UTC)
    with Session(get_engine()) as s:
        # A manual entry bridges the two groups. History includes it even without a deck.
        s.add(PlayEvent(id=3, track_id=1, played_at=start+timedelta(minutes=30)))
        s.add(PlayEvent(id=4, track_id=2, deck="B", played_at=start+timedelta(minutes=59)))
        s.commit()
    second = batch(t=int(start.timestamp()*1000)+59*60000, closed=True)
    second.update(run="2"*32, links=[dict(deck="B", token=1, track=2, play=4, start=second["frames"][0]["t"])])
    assert client.post(URL+"/samples", json=second).json()["log"] == RUN
    mix_log._cache.clear()
    assert len(client.get(URL+"/report/1").json()["recent"]) == 1
    assert client.post("/api/history/delete", json={"ids":[3]}).is_success
    other = client.get(URL+"/report/4").json()
    assert other["rows"] == [] and len(other["logs"][0]["sessions"]) == 2
    assert client.get(URL+"/report/1").json()["summary"]["count"] == 1


def exercises():
    return {"items": [
        {"transition": 1, "metric": "bars", "value": 1.5,
         "exercise": "Δοκίμασε να παρατείνεις τη μετάβαση με σταθερό ρυθμό."},
        {"transition": 1, "metric": "sync", "value": 0,
         "exercise": "Σύγκρινε την ίδια μίξη με ενεργό και ανενεργό Sync."},
    ]}


def provider_config(client):
    return client.post("/api/llm-settings", json={
        "base_url": "https://provider.invalid/v1/", "model": "fixture",
        "api_key": "synthetic-private-header", "effort": "low",
    }).json()


def enable_written(client):
    provider_config(client)
    assert client.post("/api/llm-settings", json={"mix_written": True}).json()["mix_written"]


def preview(client, play=1):
    report = client.get(URL + f"/report/{play}").json()
    return client.post(URL + f"/preview/{play}", json={"revision": report["revision"]})


def confirm(client, p):
    return client.post(URL + "/write", json={"token": p["token"]})


def set_tags(track, artist, title, state="ok"):
    from sqlmodel import Session
    from app.db import get_engine
    from app.models import Track

    with Session(get_engine()) as s:
        t = s.get(Track, track)
        t.raw_state, t.raw_artist, t.raw_title = state, artist, title
        s.commit()


def test_written_preview_and_confirmed_send(client, monkeypatch):
    import io
    from app.services import llm_client, mix_notes
    from app.services.dataset_access import maintenance_coordinator

    seen = []

    def provider(req, **kwargs):
        assert not maintenance_coordinator.active_operations
        with maintenance_coordinator.enter_maintenance(timeout_s=0.1):
            assert not mix_log.busy()
        seen.append((req.full_url, req.data))
        assert req.headers["Authorization"] == "Bearer synthetic-private-header"
        content = json.dumps(exercises(), ensure_ascii=False)
        return io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())

    monkeypatch.setattr(llm_client, "_urlopen", provider)
    record_session(client)
    folder = mix_log.home(get_settings().db_file)
    path = mix_log.log_path(folder, RUN)
    notes = mix_notes.path_for(path)
    original = path.read_bytes()
    assert not client.get("/api/llm-settings").json()["configured"]
    assert client.post("/api/llm-settings", json={"mix_written": True}).status_code == 422
    assert not provider_config(client)["mix_written"]
    assert not client.get(URL+"/report/1").json()["can_write"]
    assert preview(client).status_code == 409
    assert client.post("/api/llm-settings", json={"mix_written": "true"}).status_code == 422
    assert client.post("/api/llm-settings", json={"mix_written": True}).is_success
    assert client.get(URL+"/report/1").json()["can_write"]
    set_tags(1, "Fixture", "Pulse")
    # Deck B has the same display names but no verified tags.
    p = preview(client).json()
    assert p["model"] == "fixture" and p["destination"] == "https://provider.invalid/v1/chat/completions"
    assert "synthetic-private-header" not in json.dumps(p)
    body = json.loads(p["body"])
    assert body["model"] == "fixture" and body["reasoning_effort"] == "low"
    system, user = body["messages"]
    assert system["role"] == "system" and "ελληνικά" in system["content"]
    row, = json.loads(user["content"])
    assert set(row) == {"transition", "a", "metrics", "outgoing", "incoming"}
    assert (row["outgoing"], row["incoming"]) == ("A", "B")
    assert p["instructions"] == system["content"]
    for words in ("Deck A", "Deck B", "εξερχόμενο κομμάτι", "εισερχόμενο κομμάτι", "κάτω από 3 LU"):
        assert words in system["content"]
    assert row["a"] == {"artist": "Fixture", "title": "Pulse"}
    assert row["transition"] == 1 and row["metrics"]["start"] == 30
    assert row["metrics"]["sync"] == 0 and "level" not in row["metrics"]
    assert all(type(v) in (float, int) for v in row["metrics"].values())
    assert all(text not in p["body"] for text in (RUN, "2026-01-01", "synthetic", "clock", "recent", "play_id"))
    assert not seen and not notes.exists()
    assert client.post(URL+"/write", json={"token": p["token"], "body": "changed"}).status_code == 422
    assert confirm(client, p).json()["written"] == exercises()["items"]
    assert confirm(client, p).status_code == 409
    assert seen == [(p["destination"], p["body"].encode())]
    assert notes.is_file() and path.read_bytes() == original
    assert b"synthetic-private-header" not in notes.read_bytes()
    assert not client.delete("/api/llm-settings/api-key").json()["mix_written"]
    reopened = client.get(URL+"/report/2").json()
    assert not reopened["can_write"] and reopened["written"] == exercises()["items"]
    assert len(seen) == 1
    deletion = {k: reopened["logs"][0][k] for k in ("revision", "sessions")}
    assert client.request("DELETE", URL+"/logs/"+RUN, json=deletion).is_success
    assert not notes.exists()


def test_changes_no_one_can_hear_are_not_sent():
    from app.services import mix_written
    from app.services.recording_review import STEP_LU

    def sent(**metrics):
        row = {"metrics": {"bars": 8, "sync": 0, **metrics}, "partial": False, "reference": "b", "decks": {}}
        return mix_written._outgoing(_NoTags(), {"rows": [row]}, [{}])[0]

    class _NoTags:
        def exec(self, _):
            return []

    row = sent(level=.8, offset=0, drift=0, tempo_a=0, tempo_b=-.4, phrase_b_start=0)
    assert row["metrics"] == {"bars": 8, "sync": 0, "tempo_b": -.4, "phrase_b_start": 0}
    assert (row["outgoing"], row["incoming"]) == ("B", "A")
    assert sent(level=-STEP_LU)["metrics"]["level"] == -STEP_LU
    assert sent(level=.8 - STEP_LU)["metrics"] == {"bars": 8, "sync": 0}


def test_written_preview_rejects_stale_options_metadata_and_log(client, monkeypatch):
    from app.services import llm_client, mix_written

    monkeypatch.setattr(llm_client, "chat_json", lambda *_: pytest.fail("unapproved send"))
    record_session(client)
    enable_written(client)
    p = preview(client).json()
    for model in ["other", "fixture"]:
        client.post("/api/llm-settings", json={"model": model})
    assert confirm(client, p).status_code == 409
    p = preview(client).json()
    for on in (False, True):
        client.post("/api/llm-settings", json={"mix_written": on})
    assert confirm(client, p).status_code == 409
    p = preview(client).json()
    set_tags(1, "Fixture", "Pulse")
    assert confirm(client, p).status_code == 409
    with monkeypatch.context() as m:
        m.setattr(mix_written, "TTL", -1)
        expired = preview(client).json()
        assert confirm(client, expired).status_code == 409
    p = preview(client).json()
    log = mix_log.log_path(mix_log.home(get_settings().db_file), RUN)
    with log.open("ab") as f:
        f.write(b"\n")
    assert confirm(client, p).status_code == 409
    p = preview(client).json()
    assert client.post("/api/history/delete", json={"ids": [2]}).is_success
    assert confirm(client, p).status_code == 409


@pytest.mark.parametrize("bad", [r"C:\music\private", "/tmp/file", "file:///test", "tmp%2Fname", "clip.wav",
                                 "line\nbreak", "part\\other", "folder／name"])
def test_written_omits_path_like_labels_even_if_a_tag_matches(bad):
    from app.services.mix_written import _tag
    assert _tag(bad, bad) is None
    assert _tag("Κύμα", "Κύμα") == "Κύμα"
    assert _tag("Folder label", None) is None


def test_written_drops_unsupported_answers_and_spends_failed_send(client, monkeypatch):
    from app.services import llm_client, mix_notes

    record_session(client)
    enable_written(client)
    invalid = [None, [], {"items": exercises()["items"][:1]}, {"items": exercises()["items"] * 2}]
    for change in ({"value": 99}, {"value": True}, {"transition": 2}, {"metric": "level"},
                   {"exercise": "Δοκίμασε αλλαγές στα 999 bars."}, {"exercise": "Try a longer transition."},
                   {"exercise": "Κράτησε το Sync ανοιχτό."},
                   {"exercise": "Παίξε τη μετάβαση synthetic-private-header."},
                   {"exercise": "Βαθμός άριστα."}, {"extra": "unknown"}):
        reply = exercises()
        reply["items"][0].update(change)
        invalid.append(reply)
    for reply in invalid:
        monkeypatch.setattr(llm_client, "chat_json", lambda *args: reply)
        assert confirm(client, preview(client).json()).status_code == 409
    p = preview(client).json()

    def failure(*args):
        raise llm_client.LLMClientError("raw provider failure")

    monkeypatch.setattr(llm_client, "chat_json", failure)
    failed = confirm(client, p)
    assert failed.status_code == 502 and "raw provider" not in failed.text
    assert confirm(client, p).status_code == 409
    assert not mix_notes.path_for(mix_log.log_path(mix_log.home(get_settings().db_file), RUN)).exists()
    assert client.get(URL+"/report/2").json()["rows"][0]["metrics"]["bars"] == 1.5


@pytest.mark.parametrize("change", ["delete", "append", "generation", "disable"])
def test_no_written_result_after_change_during_provider_wait(change, client, monkeypatch):
    from app.services import llm_client, llm_config, mix_notes, mix_written

    record_session(client)
    enable_written(client)
    log = mix_log.log_path(mix_log.home(get_settings().db_file), RUN)
    p = preview(client).json()

    def while_waiting(*args):
        if change == "delete":
            log.unlink()
        elif change == "append":
            with log.open("ab") as f:
                f.write(b"\n")
        elif change == "generation":
            monkeypatch.setattr(mix_written, "_generation", lambda: ("different",))
        else:
            llm_config.save({"mix_written": False})
        return exercises()

    monkeypatch.setattr(llm_client, "chat_json", while_waiting)
    assert confirm(client, p).status_code == 409
    assert not mix_notes.path_for(log).exists()
    assert log.exists() == (change != "delete")


def test_local_backups_keep_written_notes_and_preserve_newer_copies(tmp_path):
    from app.services import mix_notes

    root = tmp_path / "synthetic"
    dataset = operations.initialize_empty(root)
    catalog = dataset.catalog_path
    folder = mix_log.home(catalog)
    path = mix_log.log_path(folder, RUN)
    path.parent.mkdir(parents=True)
    path.write_text("synthetic\n")
    report = {"start": 10, "scorecard": "local", "logs": [{"id": RUN}], "rows": []}
    mix_notes.save(folder, report, exercises()["items"])
    notes = mix_notes.path_for(path)
    local = backup.create_backup(catalog, root/"backups", identity_path=dataset.identity_path, origin="removal")
    assert mix_backup.size(backup.verify_backup(local)) == path.stat().st_size + notes.stat().st_size
    external = backup.create_backup(catalog, root/"external", identity_path=dataset.identity_path)
    assert mix_backup.MEMBER not in backup.verify_backup(external)
    notes.unlink()
    path.unlink()
    restore.request(root, local.name)
    assert restore.carry_out_pending(root)["ok"]
    assert mix_notes.saved(folder, report) == exercises()["items"]
    newer = exercises()["items"]
    newer[0]["exercise"] = "Παίξε τη μετάβαση με διαφορετική διάρκεια."
    mix_notes.save(folder, report, newer)
    restore.request(root, local.name)
    assert restore.carry_out_pending(root)["ok"]
    assert mix_notes.saved(folder, report) == newer


def test_written_revisions_follow_merged_logs_and_ignore_an_unrelated_damaged_note(client, monkeypatch):
    from app.services import llm_client, mix_notes

    record_session(client)
    enable_written(client)
    folder = mix_log.home(get_settings().db_file)
    report = client.get(URL+"/report/1").json()
    owner = mix_log.log_path(folder, "0"*32)
    owner.parent.mkdir()
    owner.write_text('{"v":1}\n')
    merged = dict(report, scorecard="merged", logs=[{"id": owner.parent.name}, {"id": RUN}])
    split = dict(merged, scorecard="split", logs=merged["logs"][:1])
    mix_notes.save(folder, split, exercises()["items"])
    mix_notes.save(folder, merged, exercises()["items"])
    damaged = mix_log.log_path(folder, "f"*32)
    damaged.parent.mkdir()
    damaged.write_text('{"v":1}\n')
    mix_notes.path_for(damaged).write_text("corrupt")
    monkeypatch.setattr(llm_client, "chat_json", lambda *_: pytest.fail("unwanted provider request"))
    mix_notes.path_for(mix_log.log_path(folder, RUN)).write_text("corrupt")
    assert not client.get(URL+"/report/1").json()["can_write"]
    assert preview(client).status_code == 409
    assert mix_notes.saved(folder, merged) and mix_notes.saved(folder, split)
    deletion = {k: report["logs"][0][k] for k in ("revision", "sessions")}
    assert client.request("DELETE", URL+"/logs/"+RUN, json=deletion).is_success
    assert mix_notes.saved(folder, merged) is None
    assert mix_notes.saved(folder, split)
    assert mix_notes.path_for(damaged).read_text() == "corrupt"
