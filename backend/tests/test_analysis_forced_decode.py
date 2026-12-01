"""A forced re-run that cannot read a file keeps the last BPM and key; a first run still records the failure."""
from datetime import UTC, datetime

from sqlmodel import select

from app.models import Track
from app.services import audio_analysis


def test_forced_rerun_keeps_values_when_decode_fails(db, tmp_path):
    db.add(Track(absolute_path=str(tmp_path / "gone.wav"), file_name="gone.wav", bpm_analyzed=147.0,
                 key_analyzed="8A", key_analyzed_confidence=0.9,
                 bpm_analyzed_method="librosa-onset-multilag-v2@133-286",
                 analyzed_at=datetime(2026, 9, 19, tzinfo=UTC)))
    db.commit()
    audio_analysis.analyze_all(db, force=True, local_only=True)
    t = db.exec(select(Track)).one()
    assert t.bpm_analyzed == 147.0 and t.key_analyzed == "8A"
    assert t.analysis_error and t.analysis_error.startswith("decode:")


def test_fresh_track_decode_failure_still_recorded(db, tmp_path):
    broken = tmp_path / "broken.wav"                 # there, and not audio
    broken.write_bytes(b"not audio")
    db.add(Track(absolute_path=str(broken), file_name="broken.wav"))
    db.commit()
    result = audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    t = db.exec(select(Track)).one()
    assert t.analyzed_at is not None and t.bpm_analyzed is None
    assert t.analysis_error.startswith("decode:")
    assert result["unreachable"] == {}


def test_a_fresh_track_whose_file_is_not_there_stays_unanalysed_and_its_folder_is_named(db, tmp_path):
    """The drive or folder went away: «μόνο νέα» must find the track again once it is back."""
    drive = tmp_path / "drive"                       # never created: an unplugged drive
    for name in ("a.wav", "b.wav"):
        db.add(Track(absolute_path=str(drive / "Music" / name), file_name=name))
    db.commit()
    result = audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    tracks = db.exec(select(Track)).all()
    assert [t.analyzed_at for t in tracks] == [None, None]
    assert all(t.analysis_error.startswith("decode:") for t in tracks)
    assert result["unreachable"] == {str(drive): 2}  # the topmost part that is gone, once, with its tracks
    assert result["analyzed"] == 0 and result["failed"] == 2

    # The drive is back: the same «μόνο νέα» run takes both again (the files are still not audio here).
    (drive / "Music").mkdir(parents=True)
    for t in tracks:
        open(t.absolute_path, "wb").write(b"not audio")
    again = audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    db.expire_all()
    assert again["failed"] == 2 and again["unreachable"] == {}
    assert all(t.analyzed_at is not None for t in db.exec(select(Track)).all())


def test_only_the_file_gone_names_its_own_folder(tmp_path):
    (tmp_path / "Music").mkdir()
    there = tmp_path / "Music" / "there.wav"
    there.write_bytes(b"x")
    assert audio_analysis._away_folder(str(there)) is None
    assert audio_analysis._away_folder(str(tmp_path / "Music" / "gone.wav")) == str(tmp_path / "Music")
    assert audio_analysis._away_folder(str(tmp_path / "Volume" / "Music" / "gone.wav")) == str(tmp_path / "Volume")
