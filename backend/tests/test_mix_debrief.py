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
    frames = overlap()
    frames[40] = {"kind": "gap", "reason": "post", "count": 10}
    rows, gaps = score(frames)
    assert len(gaps) == 1 and len(rows) == 2 and all(r["partial"] for r in rows)
    assert all(r["metrics"]["bars"] is None for r in rows)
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
