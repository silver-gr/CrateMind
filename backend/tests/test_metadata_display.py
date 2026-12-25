"""Display inference is reversible and does not promote provider identities."""
import json
import sqlite3

import pytest

from app.models import Track
from app.services import canonical_library, metadata_display as display
from app.services.metadata_reader import display_title_hints, infer_tags_from_filename
from app.services.tempo import effective_bpm, effective_bpm_values
from pathlib import Path


@pytest.fixture
def identity():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE entities(id TEXT PRIMARY KEY,service TEXT,recording_id TEXT,
          local_track_id INTEGER,artist TEXT,title TEXT,metadata_json TEXT,normalized_json TEXT);
        CREATE TABLE candidates(left_id TEXT,right_id TEXT,score REAL,evidence_json TEXT);
    """
    )
    db.executescript(canonical_library.SCHEMA)
    yield db
    db.close()


def source(db, sid, artist, title, *, performer=None, uploader=None, analyzed=None, rid=None):
    service = "local" if sid.startswith("local:") else "soundcloud"
    rid = rid or sid
    raw = {"bpm_analyzed": analyzed, "uploader": uploader}
    normalized = {"artist": performer if service == "soundcloud" else artist, "uploader": uploader}
    db.execute("INSERT INTO entities VALUES (?,?,?,?,?,?,?,?)", (
        sid, service, rid, int(sid.split(":")[1]) if service == "local" else None,
        artist, title, json.dumps(raw), json.dumps(normalized)))
    db.execute("INSERT OR IGNORE INTO canonical_recordings VALUES (?,?,?,?,?,?,?,?,?)", (
        rid, title, artist, "", "", "review", "{}", "{}", "now"))
    return sid


def candidate(db, local, remote, *, score=72, title=1, duration=.1, conflicts=None):
    evidence = {"title_similarity": title, "duration_delta_seconds": duration,
                "conflicts": conflicts or []}
    db.execute("INSERT INTO candidates VALUES (?,?,?,?)", (local, remote, score, json.dumps(evidence)))


@pytest.mark.parametrize(("title", "expected", "bpm"), [
    ("Epsilon [202]", "Epsilon", 202),
    ("Mescaline (177bpm)", "Mescaline", 177),
    ("The Mother Load [170] (OVNI RECORDS 08)", "The Mother Load", 170),
    ("Freack Out (198Bpm) V.A AQUARIUS Vol.1", "Freack Out", 198),
    ("We Are Gods (Shrinkhead Remix) (195 Bpm) V.A AQUARIUS Vol.1", "We Are Gods (Shrinkhead Remix)", 195),
    ("Synchronicity City 3.0", "Synchronicity City 3.0", None),
    ("Nightcall (Area 88)", "Nightcall (Area 88)", None),
    ("Route 66", "Route 66", None),
    ("Aquarius", "Aquarius", None),
    ("Song (Original Mix) [280]", "Song", 280),
])
def test_title_cleaning_keeps_meaningful_versions(title, expected, bpm):
    assert display_title_hints(title) == (expected, bpm)


def test_fields_are_independent_and_sources_unchanged(identity):
    local = source(identity, "local:1", "1", "Song [170]")
    remote = source(identity, "soundcloud:1", "Publisher", "1 - Song [170]", performer="Real Artist")
    candidate(identity, local, remote, conflicts=["artist_conflict"])
    before = identity.total_changes
    identity.execute("PRAGMA query_only=ON")
    row = display.recordings(identity, [local])[local]
    assert (row["title"], row["artist"], row["display_bpm_hint"]) == ("Song", "Real Artist", 170)
    assert row["metadata_provenance"]["artist"]["accepted_identity"] is False
    assert identity.total_changes == before
    assert identity.execute("SELECT artist,title FROM entities WHERE id=?", (local,)).fetchone()[:] == ("1", "Song [170]")


def test_uploader_inference_and_numeric_tempo_guard(identity):
    a = source(identity, "local:1", "1", "City 3.0")
    b = source(identity, "soundcloud:1", "globular", "1 - City 3.0", uploader="globular")
    candidate(identity, a, b)
    c = source(identity, "local:2", "280", "Unknown meaning", analyzed=140.4)
    d = source(identity, "soundcloud:2", "Unrelated uploader", "280 - Unknown meaning", uploader="Unrelated uploader")
    candidate(identity, c, d, score=69.9)
    rows = display.recordings(identity, [a, c])
    assert rows[a]["artist"] == "globular"
    assert rows[a]["metadata_provenance"]["artist"]["basis"] == "inferred_uploader"
    assert rows[c]["artist"] == ""
    assert rows[c]["display_bpm_hint"] == 280


@pytest.mark.parametrize("state", ["human", "kept_local", "rejected"])
def test_manual_decisions_are_exact(identity, state):
    sid = source(identity, "local:1", "1", "Hand chosen [170]")
    identity.execute("UPDATE canonical_recordings SET state=?", (state,))
    row = display.recordings(identity, [sid])[sid]
    assert (row["artist"], row["title"]) == ("1", "Hand chosen [170]")


@pytest.mark.parametrize("bad", [
    {"score": 64.9}, {"title": .94}, {"duration": 7},
    {"conflicts": ["duration_conflict"]}, {"conflicts": ["previously_rejected"]},
    {"conflicts": ["version_mismatch"]},
])
def test_inference_guards_but_still_cleans_title(identity, bad):
    a = source(identity, "local:1", "1", "Song [170]")
    b = source(identity, "soundcloud:1", "Artist", "Song", performer="Artist")
    candidate(identity, a, b, **bad)
    row = display.recordings(identity, [a])[a]
    assert row["artist"] == ""
    assert row["title"] == "Song"


def test_different_recording_near_tie_blocks_even_below_minimum(identity):
    a = source(identity, "local:1", "1", "Song")
    b = source(identity, "soundcloud:1", "Artist A", "Song", performer="Artist A")
    c = source(identity, "soundcloud:2", "Artist B", "Song", performer="Artist B")
    candidate(identity, a, b, score=66)
    candidate(identity, a, c, score=64)
    assert display.recordings(identity, [a])[a]["artist"] == ""


def test_revoked_and_blocked_links_never_infer(identity):
    a = source(identity, "local:1", "1", "Song")
    b = source(identity, "soundcloud:1", "Artist", "Song", performer="Artist")
    candidate(identity, a, b)
    identity.execute("INSERT INTO canonical_blocks VALUES (?,?,?)", (b, a, "historical_rejection"))
    assert display.recordings(identity, [a])[a]["artist"] == ""
    identity.execute("DELETE FROM canonical_blocks")
    identity.execute("INSERT INTO identity_acceptances VALUES (?,?,?,?,?,?,?,?,?)", (b,a,"local:soundcloud",80,"test","{}","then","human","now"))
    assert display.recordings(identity, [a])[a]["artist"] == ""


def test_bulk_queries_do_not_grow_per_track(identity):
    for n in range(1, 101):
        source(identity, f"local:{n}", "Artist", "Song [170]")
    statements = []
    identity.set_trace_callback(statements.append)
    result = display.recordings(identity, [f"local:{n}" for n in range(1,101)])
    assert len(result) == 100
    assert len(statements) <= 4


def test_tempo_and_sql_filter_preserve_metadata_octave_and_manual(db):
    track = Track(absolute_path="/tmp/song.mp3", file_name="song.mp3", extension="mp3",
                  artist="280", title="Meaning", bpm_analyzed=140.4)
    assert effective_bpm(track) == 280
    db.add(track)
    db.commit()
    from app.services.search import search
    assert [t.id for t in search(db, "bpm:280")] == [track.id]
    track.bpm_consensus, track.bpm_consensus_sources = 142, "manual:local"
    assert effective_bpm(track) == 142
    assert effective_bpm_values(None,140.4,142,"manual:local","280","Meaning") == 142
    assert infer_tags_from_filename(Path("Artist - Song [280].mp3"))["bpm"] == 280


def test_list_detail_and_sets_share_projection(client, monkeypatch):
    """Integration uses the real serializers with a generated identity read model."""
    from app.api import tracks, sets
    from app import db as dbmod
    from sqlmodel import Session
    from app.models import DJSet, SetTrack
    from contextlib import contextmanager

    identity = sqlite3.connect(":memory:", check_same_thread=False)
    identity.row_factory = sqlite3.Row
    identity.executescript("CREATE TABLE entities(id TEXT PRIMARY KEY,service TEXT,recording_id TEXT,local_track_id INTEGER,artist TEXT,title TEXT,metadata_json TEXT,normalized_json TEXT); CREATE TABLE candidates(left_id TEXT,right_id TEXT,score REAL,evidence_json TEXT);")
    identity.executescript(canonical_library.SCHEMA)
    @contextmanager
    def connect():
        yield identity
    monkeypatch.setattr("app.services.identity_library.connect", connect)
    # Provider card assembly is separately covered; this check targets the main
    # track payload consumed by the player, lists and set builder.
    monkeypatch.setattr(tracks.soundcloud, "track_detail", lambda *_: {})
    with Session(dbmod.get_engine()) as session:
        track = Track(absolute_path="/tmp/song.mp3",file_name="song.mp3",extension="mp3",artist="280",title="Meaning",bpm_analyzed=140.4)
        session.add(track)
        djset = DJSet(title="Fixture")
        session.add(djset)
        session.commit()
        session.refresh(track)
        session.refresh(djset)
        session.add(SetTrack(set_id=djset.id,track_id=track.id,position=0))
        session.commit()
        source(identity,f"local:{track.id}","280","Meaning",analyzed=140.4)
        payloads = [tracks._list_payload(session,[track])[0], tracks._track_payload(session,track)["track"],
                    sets.get_set(djset.id,session)["tracks"][0]["track"]]
        assert {(row["artist"],row["title"],row["display_bpm"]) for row in payloads} == {("","Meaning",280)}
        assert track.artist == "280" and track.bpm is None
    identity.close()


def test_recording_detail_collections_recovery_and_metadata_queue_agree(tmp_path):
    from .test_stabilization import catalog
    from app.services import canonical_queue, identity_library, library_collections, library_completeness
    identity = catalog(tmp_path)
    identity.execute("UPDATE canonical_recordings SET title='Song [170]',state='review' WHERE recording_id='local:1'")
    detail = canonical_library.detail(identity,"local:1")
    browse = identity_library.list_items(identity)["items"][0]
    entries = library_collections.collection(identity,"import")["entries"]
    recovery = library_completeness.index(identity)["local:1"]
    queue = canonical_queue.list_items(identity,view="all")["items"][0]
    for row in [detail,browse,*entries,recovery,queue]:
        assert row["title"] == "Song"
        assert row["original_title"] == "Song [170]"
    assert identity.execute("SELECT title FROM canonical_recordings WHERE recording_id='local:1'").fetchone()[0] == "Song [170]"


def test_near_tie_evidence_and_retired_provider_block_inference(identity):
    a = source(identity,"local:1","1","Song [170]")
    b = source(identity,"soundcloud:1","Artist","Song",performer="Artist")
    candidate(identity,a,b)
    identity.execute("UPDATE candidates SET evidence_json=json_set(evidence_json,'$.near_tie_review',json('true'))")
    assert display.recordings(identity,[a])[a]["artist"] == ""
    identity.execute("UPDATE candidates SET evidence_json=json_remove(evidence_json,'$.near_tie_review')")
    identity.execute("UPDATE entities SET metadata_json=json_set(metadata_json,'$.asset_lifecycle.state','retired') WHERE id=?",(b,))
    assert display.recordings(identity,[a])[a]["artist"] == ""


@pytest.mark.parametrize("state,expected", [("review","MinDelve"),("human","& MinDelve"),("kept_local","& MinDelve"),("rejected","& MinDelve")])
def test_leading_credit_separator_cleanup_preserves_manual(identity,state,expected):
    local = source(identity,"local:1","& MinDelve","Epsilon [202]")
    identity.execute("UPDATE canonical_recordings SET state=?",(state,))
    projected = display.recordings(identity,[local])[local]
    assert projected["artist"] == expected
    assert identity.execute("SELECT artist FROM canonical_recordings").fetchone()[0] == "& MinDelve"


def test_inferred_artist_search_matches_display_and_honors_manual(db,identity,monkeypatch):
    from contextlib import nullcontext
    from app.services import identity_library, search
    track = Track(absolute_path="/tmp/search.mp3",file_name="search.mp3",extension="mp3",artist="1",title="City 3.0 [170]")
    db.add(track)
    db.commit()
    local = source(identity,f"local:{track.id}","1","City 3.0 [170]")
    remote = source(identity,"soundcloud:1","globular","1 - City 3.0 [170]",uploader="globular")
    candidate(identity,local,remote,score=72.9)
    # An unrelated malformed observation proves search does not deserialize the
    # whole library while looking up a newly inferred name.
    other = source(identity,"local:99","Other artist","Other song")
    identity.execute("UPDATE entities SET normalized_json='malformed' WHERE id=?",(other,))
    monkeypatch.setattr(identity_library,"connect",lambda: nullcontext(identity))
    for query in ("artist:globular","globular","globular City","City","artist:1"):
        assert [row.id for row in search.search(db,query)] == [track.id]
    for state in ("human","kept_local","rejected"):
        identity.execute("UPDATE canonical_recordings SET state=? WHERE recording_id=?",(state,local))
        assert search.search(db,"artist:globular") == []
        assert search.search(db,"globular") == []
    identity.execute("UPDATE canonical_recordings SET state='review' WHERE recording_id=?",(local,))
    identity.execute("UPDATE candidates SET evidence_json=json_set(evidence_json,'$.conflicts',json('[\"previously_rejected\"]'))")
    assert search.search(db,"artist:globular") == []


@pytest.mark.parametrize("artist,title,expected_artist,expected_title", [
    ("Artist A","Artist A - Song [170]","Artist A","Song"),
    ("Some Records","Artist A - Song (Special Remix) [170]","Artist A","Song (Special Remix)"),
    ("Some Records","Some Records - Artist A - Song (Original Mix)","Artist A","Song"),
    ("Artist A","Artist A - Dreams - Part II (Special Remix)","Artist A","Dreams - Part II (Special Remix)"),
    ("Artist A","Dreams - Part II","Artist A","Dreams - Part II"),
    ("Artist A","Other Artist - Song (Special Remix)","Artist A","Other Artist - Song (Special Remix)"),
])
def test_safe_local_artist_title_projection(identity,artist,title,expected_artist,expected_title):
    local = source(identity,"local:1",artist,title)
    before = identity.total_changes
    projected = display.recordings(identity,[local])[local]
    assert (projected["artist"],projected["title"]) == (expected_artist,expected_title)
    assert identity.total_changes == before
    assert identity.execute("SELECT artist,title FROM entities WHERE id=?",(local,)).fetchone()[:] == (artist,title)


@pytest.mark.parametrize("state",["human","kept_local","rejected"])
def test_manual_local_artist_title_wrappers_are_preserved(identity,state):
    local = source(identity,"local:1","Some Records","Artist A - Song (Special Remix) [170]")
    identity.execute("UPDATE canonical_recordings SET state=?",(state,))
    projected = display.recordings(identity,[local])[local]
    assert (projected["artist"],projected["title"]) == ("Some Records","Artist A - Song (Special Remix) [170]")


def test_canonical_inferred_performer_credits_keep_originals(tmp_path):
    from .test_stabilization import catalog
    identity = catalog(tmp_path)
    identity.execute("UPDATE canonical_recordings SET artist='Some Records',title='Artist A - Song (Special Remix)',state='review' WHERE recording_id='local:1'")
    identity.execute("UPDATE entities SET artist='Some Records',title='Artist A - Song (Special Remix)',normalized_json=json_set(normalized_json,'$.artist','Some Records') WHERE id='local:1'")
    canonical_library.set_credits(identity,'local:1',[{'name':'Some Records','role':'primary'}])
    before = identity.total_changes
    projected = canonical_library.detail(identity,'local:1')
    assert (projected['artist'],projected['title']) == ('Artist A','Song (Special Remix)')
    assert projected['credits'][0]['name'] == 'Artist A'
    assert projected['original_credits'][0]['name'] == 'Some Records'
    assert projected['metadata_provenance']['artist']['accepted_identity'] is False
    assert identity.total_changes == before


def test_artist_search_finds_local_title_credit_without_provider(db,identity,monkeypatch):
    from contextlib import nullcontext
    from app.services import identity_library, search
    track = Track(absolute_path="/tmp/local-credit.mp3",file_name="local-credit.mp3",extension="mp3",artist="Some Records",title="Artist A - Song (Special Remix)")
    db.add(track)
    db.commit()
    local = source(identity,f"local:{track.id}",track.artist,track.title)
    monkeypatch.setattr(identity_library,"connect",lambda: nullcontext(identity))
    assert [row.id for row in search.search(db,"artist:Artist")] == [track.id]
    assert [row.id for row in search.search(db,'artist:"Artist A"')] == [track.id]
    assert search.search(db,'artist:"Special Remix"') == []
    identity.execute("UPDATE canonical_recordings SET state='kept_local' WHERE recording_id=?",(local,))
    assert search.search(db,'artist:"Artist A"') == []


def proposal_catalog():
    from .test_canonical import fixture_db, entity, put
    identity = fixture_db()
    identity.executescript(canonical_library.SCHEMA)
    local = entity('local:1','local',artist='1',title='City 3.0 [170]')
    remote = entity('soundcloud:tracks:99','soundcloud',artist=None,title='1 - City 3.0 [170]')
    remote['artist'] = 'globular'
    remote['metadata_json'] = json.dumps({'uploader':'globular'})
    for item in (local,remote):
        put(identity,item)
    original = {'artist':'1','title':'City 3.0 [170]','credits':[{'name':'1','role':'primary'}], 'version':'','release':None}
    evidence = {'observations':[{'id':'local:1','service':'local','artist':'1','title':'City 3.0 [170]'}], 'patterns':[]}
    identity.execute('INSERT INTO canonical_recordings VALUES (?,?,?,?,?,?,?,?,?)',('local:1',original['title'],original['artist'],'',None,'review',json.dumps(original),json.dumps(evidence),'now'))
    canonical_library.set_credits(identity,'local:1',original['credits'])
    identity.execute('INSERT INTO candidates VALUES (?,?,?,?,?,?)',('local:1',remote['id'],'local:soundcloud',72.9,'PROBABLE',json.dumps({'title_similarity':1,'duration_delta_seconds':.1,'conflicts':[]})))
    return identity,original


def test_displayed_inferred_proposal_is_accepted_only_by_explicit_decision():
    identity,original = proposal_catalog()
    before = identity.total_changes
    projected = canonical_library.detail(identity,'local:1')
    assert projected['original_proposal'] == original
    assert (projected['proposal']['artist'],projected['proposal']['title']) == ('globular','City 3.0')
    assert projected['proposal']['credits'][0]['name'] == 'globular'
    assert projected['proposal']['metadata_provenance']['artist']['accepted_identity'] is False
    assert projected['evidence']['observations'][0]['artist'] == '1'
    assert identity.total_changes == before
    assert json.loads(identity.execute('SELECT proposal_json FROM canonical_recordings').fetchone()[0]) == original
    accepted = canonical_library.review(identity,'local:1','accept')
    assert (accepted['artist'],accepted['title'],accepted['state']) == ('globular','City 3.0','human')
    assert accepted['credits'][0]['name'] == 'globular'
    assert accepted['proposal']['artist'] == 'globular'
    assert accepted['proposal']['title'] == 'City 3.0'
    repeated = canonical_library.review(identity,'local:1','accept')
    assert repeated['artist'] == repeated['proposal']['artist'] == 'globular'
    # Accepting metadata never accepts the inferred provider identity.
    assert identity.execute('SELECT count(*) FROM identity_acceptances').fetchone()[0] == 0
    event = identity.execute('SELECT before_json,after_json FROM canonical_events ORDER BY id LIMIT 1').fetchone()
    assert json.loads(event['before_json'])['original_proposal'] == original
    assert json.loads(event['after_json'])['artist'] == 'globular'


@pytest.mark.parametrize('state',['human','kept_local','rejected'])
def test_manual_proposal_and_credits_remain_exact(state):
    identity,original = proposal_catalog()
    identity.execute('UPDATE canonical_recordings SET state=?',(state,))
    before = identity.total_changes
    projected = canonical_library.detail(identity,'local:1')
    assert projected['proposal'] == original
    assert 'original_proposal' not in projected
    assert projected['credits'][0]['name'] == '1'
    assert (projected['artist'],projected['title']) == ('1','City 3.0 [170]')
    assert identity.total_changes == before


def test_title_only_cleaning_keeps_review_proposal_consistent(tmp_path):
    from .test_stabilization import catalog
    identity = catalog(tmp_path)
    identity.execute("UPDATE canonical_recordings SET title='Song [170]',state='review' WHERE recording_id='local:1'")
    before = identity.total_changes
    projected = canonical_library.detail(identity,'local:1')
    assert projected['proposal']['artist'] == projected['artist'] == 'Artist A'
    assert projected['proposal']['title'] == projected['title'] == 'Song'
    assert projected['proposal']['credits'][0]['name'] == 'Artist A'
    assert 'original_proposal' in projected
    assert identity.total_changes == before


def test_explicit_edit_updates_future_editor_proposal():
    identity,_ = proposal_catalog()
    edited = canonical_library.review(identity,'local:1','edit',{'artist':'ignored','title':'Hand title','credits':[{'name':'Hand artist','role':'primary'}]})
    assert edited['artist'] == edited['proposal']['artist'] == 'Hand artist'
    assert edited['title'] == edited['proposal']['title'] == 'Hand title'
    assert canonical_library.review(identity,'local:1','accept')['artist'] == 'Hand artist'


@pytest.mark.parametrize('artist,title,filename,expected', [
    ('Kaikkialla & AlpsCore', 'Records', 'Kaikkialla & AlpsCore - Phatty (200) Soon on STZ - Records.mp3', 'Phatty'),
    ('Kaikkialla', 'Records', '3266 The Sumerian [190] Soon On STZ - Records.mp3', 'The Sumerian'),
    ('Kaikkialla And Twisted Kala', 'Badgers Rec', '297 Inner Twisted - Badgers Rec.mp3', 'Inner Twisted'),
    ('Kaikkialla', 'Edit) Released on Modern Witches (Hypnotic Tribe)', 'AFRICA 192 (RMX - Edit) Released on Modern Witches (Hypnotic Tribe).mp3', 'AFRICA (RMX - Edit)'),
    ('Artist', 'Records', 'Artist - Records.mp3', 'Records'),
    ('Artist', 'Music', 'Different Artist - Another Song.mp3', 'Music'),
])
def test_recovers_only_demonstrably_truncated_filename_titles(identity, artist, title, filename, expected):
    local = source(identity, 'local:1', artist, title)
    identity.execute("UPDATE entities SET metadata_json=json_set(metadata_json,'$.file_name',?)", (filename,))
    before = identity.total_changes
    identity.execute('PRAGMA query_only=ON')
    row = display.recordings(identity, [local])[local]
    assert row['title'] == expected
    assert identity.total_changes == before
    assert identity.execute('SELECT title FROM entities').fetchone()[0] == title


def test_collaborator_inside_title_is_restored_without_uploader(identity):
    local = source(identity, 'local:1', 'Girisha /Girishanti', 'Kaikkialla Vs Girisha -Vision On Brutality [200] unmastered')
    row = display.recordings(identity, [local])[local]
    assert row['title'] == 'Vision On Brutality'
    assert row['artist'] == 'Kaikkialla Vs Girisha'


def test_local_projection_without_identity_preserves_raw_fields(db):
    rows = [{'id': 1, 'artist': 'Artist', 'title': 'Song [180] Released on Label Records', 'file_name': 'song.mp3'}]
    canonical_library.overlay(rows, db)
    assert rows[0]['title'] == 'Song'
    assert rows[0]['original_title'] == 'Song [180] Released on Label Records'


@pytest.mark.parametrize('artist,title,filename', [
    ('Artist', 'For The Records', 'Best of For The Records.wav'),
    ('Artist', 'Edit)', 'Master Edit).wav'),
    ('', 'Dreams - Part II', 'Dreams - Part II.wav'),
])
def test_source_recovery_requires_structural_evidence(artist, title, filename):
    row = display.source_fields({'service': 'local', 'artist': artist, 'title': title,
                                 'metadata_json': json.dumps({'file_name': filename})})
    assert (row['artist'], row['title']) == (artist, title)


@pytest.mark.parametrize('state', ['human', 'kept_local', 'rejected'])
def test_manual_recovered_filename_is_never_substituted(identity, state):
    local = source(identity, 'local:1', 'Artist', 'Records')
    identity.execute("UPDATE entities SET metadata_json=json_set(metadata_json,'$.file_name',?)", ('Artist - Song [180] Soon on Label - Records.mp3',))
    identity.execute('UPDATE canonical_recordings SET state=?', (state,))
    assert display.recordings(identity, [local])[local]['title'] == 'Records'


def test_source_projection_does_not_guess_performer_for_uncredited_local():
    row = display.source_fields({'service': 'local', 'artist': '', 'title': 'Alien Dopamine Friendly -93:14 o’Clock'})
    assert row['title'] == 'Alien Dopamine Friendly -93:14 o’Clock'
    assert row['artist'] == ''


def test_source_projection_preserves_preferred_performer_title_pair(identity):
    local = source(identity, 'local:1', '1', 'Alien Dopamine Friendly -93:14 o’Clock')
    identity.execute("UPDATE canonical_recordings SET artist='Ioon Cosmic Downtempo'")
    row = display.recordings(identity, [local])[local]
    assert row['artist'] == 'Ioon Cosmic Downtempo'
    assert row['title'] == 'Alien Dopamine Friendly -93:14 o’Clock'


def test_recovered_title_search_checks_projection_and_manual_choice(identity):
    from app.services.identity_matching import text_key
    local = source(identity, 'local:1', 'Artist', 'Records')
    identity.execute("UPDATE entities SET metadata_json=json_set(metadata_json,'$.file_name',?)", ('Artist - Phatty [200] Soon on Label - Records.mp3',))
    identity.create_function('cratemind_text', 1, text_key)
    assert display.search_local_ids(identity, ['Phatty']) == [1]
    assert display.search_local_ids(identity, ['Phatty'], field='artist') == []
    assert display.search_local_ids(identity, ['Soon']) == []
    identity.execute("UPDATE canonical_recordings SET state='human'")
    assert display.search_local_ids(identity, ['Phatty']) == []


def test_partial_collaboration_overlap_does_not_replace_credit(identity):
    local = source(identity, 'local:1', 'Artist A & Artist C', 'Artist A & Artist B - Song [180]')
    row = display.recordings(identity, [local])[local]
    assert row['artist'] == 'Artist A & Artist C'
    assert row['title'] == 'Artist A & Artist B - Song'


@pytest.mark.parametrize('title,artist,expected', [
    ('Quantiko- Inside You', 'Quantiko', ('Quantiko', 'Inside You')),
    ('XENROX- ENERGY 204', 'Xenrox', ('Xenrox', 'ENERGY 204')),
    ('Hi-Tech- Song', 'Hi-Tech', ('Hi-Tech', 'Song')),
    ('Artist A - Song', 'Artist A', ('Artist A', 'Song')),
    ('Acid-Drop', 'Acid', ('Acid', 'Acid-Drop')),
    ('Neutra-Us is Noise', 'Neutra', ('Neutra', 'Neutra-Us is Noise')),
    ('Acid- Drop', 'Basic', ('Basic', 'Acid- Drop')),
    ('Records- Song', 'Records', ('Records', 'Records- Song')),
    ('!!- Song', '', ('', '!!- Song')),
])
def test_unspaced_artist_dash_splits_off_only_the_artist(title, artist, expected):
    assert display._split_credit(title, artist) == expected


def test_display_rules_reach_the_projection_and_never_the_sources(identity):
    rows = [source(identity, 'local:1', 'Synthe ♫', 'Ascara (Original Mix)'),
            source(identity, 'local:2', 'Moriko (Orbita Records)', 'Prelude'),
            source(identity, 'local:3', 'Quantiko', 'Quantiko- Inside You'),
            source(identity, 'local:4', 'PSY-TRANCE ◉ Green Hill', 'Holiday - Flash Remix')]
    unknown = source(identity, 'local:5', 'Unknown Artist', 'Quantiko- Rasengan')
    source(identity, 'soundcloud:6', 'uploader', 'Quantiko- Rasengan', performer='Quantiko', rid=unknown)
    before = identity.total_changes
    projected = display.recordings(identity, [*rows, unknown])
    assert [(projected[r]['artist'], projected[r]['title']) for r in (*rows, unknown)] == [
        ('Synthe', 'Ascara'), ('Moriko', 'Prelude'), ('Quantiko', 'Inside You'),
        ('Green Hill', 'Holiday (Flash Remix)'), ('Quantiko', 'Rasengan')]
    assert projected[rows[0]]['metadata_provenance']['artist']['basis'] == 'metadata_wrappers'
    assert identity.total_changes == before
    assert identity.execute("SELECT artist,title FROM canonical_recordings WHERE recording_id='local:1'").fetchone()[:] == (
        'Synthe ♫', 'Ascara (Original Mix)')


@pytest.mark.parametrize('state', ['human', 'kept_local', 'rejected'])
def test_display_rules_leave_manual_metadata_exact(identity, state):
    local = source(identity, 'local:1', 'Synthe ♫', 'Ascara (Original Mix)')
    identity.execute('UPDATE canonical_recordings SET state=?', (state,))
    projected = display.recordings(identity, [local])[local]
    assert (projected['artist'], projected['title']) == ('Synthe ♫', 'Ascara (Original Mix)')


def test_display_rules_without_identity_keep_the_original_fields(db):
    rows = [{'id': 1, 'artist': '∞ Kovaty ∞', 'title': 'Expanding (Original Mix) //', 'file_name': 'expanding.mp3'}]
    canonical_library.overlay(rows, db)
    assert (rows[0]['artist'], rows[0]['title']) == ('Kovaty', 'Expanding')
    assert (rows[0]['original_artist'], rows[0]['original_title']) == ('∞ Kovaty ∞', 'Expanding (Original Mix) //')


@pytest.mark.parametrize('artist,title,expected', [
    ('Sola Records', 'Kaiza - Drift Edit', ('Kaiza', 'Drift Edit')),  # the credit split comes before D5
    ('Kaiza', 'Kaiza - Drift Edit', ('Kaiza', 'Drift Edit')),
    ('Kaiza', 'Drift - Morro Remix', ('Kaiza', 'Drift (Morro Remix)')),
])
def test_credit_split_runs_before_the_display_rules(artist, title, expected):
    row = display.source_fields({'service': 'local', 'artist': artist, 'title': title, 'metadata_json': '{}'})
    assert (row['artist'], row['title']) == expected


@pytest.mark.parametrize('performer,expected_title', [
    ('Artist A', 'Artist A & Artist B - Song'),
    ('Artist A, Artist B', 'Song'),
])
def test_inferred_performer_splits_the_title_only_when_it_is_the_whole_head(identity, performer, expected_title):
    local = source(identity, 'local:1', 'Unknown Artist', 'Artist A & Artist B - Song')
    source(identity, 'soundcloud:2', 'uploader', 'Artist A & Artist B - Song', performer=performer, rid=local)
    identity.execute("UPDATE canonical_recordings SET state='derived'")
    row = display.recordings(identity, [local])[local]
    assert (row['artist'], row['title']) == (performer, expected_title)


def test_provider_credit_gets_the_artist_display_rules(identity):
    local = source(identity, 'local:1', 'Unknown Artist', 'Prelude')
    source(identity, 'soundcloud:2', 'uploader', 'Prelude', performer='Vexa (Orbita Records)', rid=local)
    assert display.recordings(identity, [local])[local]['artist'] == 'Vexa'


TITLE_SUFFIX_CASES = [
    # (title, filename stem): regex metacharacters, the three dashes, case, a missing separator and a match not at the end
    ("Song (Original Mix", "01 Artist - Song (Original Mix)"),
    ("Track [Remix]", "Artist – track [remix]"),
    ("a+b*c?", "X — A+B*C?"),
    ("Dawn", "Artist-Dawn"),
    ("Dawn", "Artist - Dawn - Extended"),
    ("Sun Records", "Artist - Title - Sun Records"),
    ("Ωδή", "Καλλιτέχνης - ΩΔΉ"),
    ("", "Artist - "),
]


@pytest.mark.parametrize("title,stem", TITLE_SUFFIX_CASES)
def test_cached_title_suffix_matches_the_inline_pattern(title, stem):
    import re
    inline = re.search(r'\s[-–—]\s*' + re.escape(title) + r'$', stem, re.I)
    cached = display._title_suffix(title).search(stem)
    assert (cached and cached.span()) == (inline and inline.span())
    assert display._title_suffix(title) is display._title_suffix(title)  # compiled once per title


def test_source_fields_filename_recovery_with_the_cached_suffix():
    def fields(title, file_name, artist="Artist"):
        row = display.source_fields({'id': 'local:1', 'service': 'local', 'artist': artist, 'title': title,
                                     'metadata_json': json.dumps({'file_name': file_name})})
        return row['artist'], row['title'], row['metadata_provenance'].get('title', {}).get('basis')
    # A label tail recovers the title from the filename; a balanced version split does too; a plain title stays.
    assert fields("Sun Records", "Artist - Dawn - Sun Records.mp3") == ("Artist", "Dawn", "filename_parser_recovery")
    assert fields("Mix)", "Artist - Song (Club - Mix).mp3") == ("Artist", "Song (Club - Mix)", "filename_parser_recovery")
    assert fields("Dawn", "Artist - Dawn.mp3") == ("Artist", "Dawn", None)


def test_a_title_pattern_is_compiled_only_where_it_can_recover_a_title():
    """One pattern per title was compiled on every cold list build; only a label tail or a broken bracket can use it."""
    display._title_suffix.cache_clear()
    for title in ("Dawn", "Song (Club Mix)", "Track [Remix]"):
        display.source_fields({'id': 'local:1', 'service': 'local', 'artist': 'Artist', 'title': title,
                               'metadata_json': json.dumps({'file_name': f"Artist - {title}.mp3"})})
    assert display._title_suffix.cache_info().currsize == 0
    for title in ("Sun Records", "Mix)"):
        display.source_fields({'id': 'local:1', 'service': 'local', 'artist': 'Artist', 'title': title,
                               'metadata_json': json.dumps({'file_name': f"Artist - Dawn (A - {title}.mp3"})})
    assert display._title_suffix.cache_info().currsize == 2


@pytest.mark.parametrize("entity,metadata,normalized", [
    ({'id': 'local:1', 'service': 'local', 'artist': 'Artist', 'title': 'Mix)'}, {'file_name': 'Artist - Song (Club - Mix).mp3'}, {}),
    ({'id': 'local:2', 'service': 'local', 'artist': 'Artist', 'title': 'Dawn unmastered 24bit'}, {'file_name': None}, {'file_name': 'Artist - Dawn.wav'}),
    ({'id': 'soundcloud:tracks:1', 'service': 'soundcloud', 'artist': 'Uploader', 'title': 'Artist - Dawn'}, {'uploader': 'Uploader'}, {'artist': ''}),
])
def test_an_observation_parsed_by_its_caller_reads_like_its_json(entity, metadata, normalized):
    import copy
    texts = {**entity, 'metadata_json': json.dumps(metadata), 'normalized_json': json.dumps(normalized)}
    parsed = {**entity, 'metadata': metadata, 'normalized': normalized}
    before = copy.deepcopy(parsed)
    assert display.source_fields(parsed) == display.source_fields(texts)
    assert display.source_comments(parsed) == display.source_comments(texts)
    assert parsed == before  # read only: the caller goes on with the same values
