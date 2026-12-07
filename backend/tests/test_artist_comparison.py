import json
from datetime import UTC, datetime

from app.models import ArtistProfile, ArtistReview
from app.services.artist_genre_research import WORKFLOW_VERSION
from app.services.artist_intelligence import enrich_artist_profiles


def candidate(status='classified', genre='Hi-Tech'):
    research = {'workflow': WORKFLOW_VERSION, 'status': status,
                'sources': [{'url': 'https://example.org/artist', 'evidence': 'Label evidence'}],
                'reason': 'Genre evidence', 'outside_genre': None,
                'model': 'gpt-6-luna', 'reasoning_effort': 'max'}
    return {'primary_subgenre': genre if status == 'classified' else None,
            'scene_cluster': 'hi-tech', 'secondary_subgenres_json': '[]',
            'confidence_label': 'high', 'needs_review': True, 'notes': 'Genre evidence',
            'raw_llm_json': json.dumps({'research': research}), 'research': research}


def test_comparison_keeps_active_profile_and_confirmation_blocks_enrichment(db, monkeypatch):
    p = ArtistProfile(normalized_name='crone', canonical_name='Crone', track_count=10, primary_subgenre='Forest', last_enriched_at=datetime.now(UTC))
    db.add(p); db.commit()
    review = ArtistReview(artist_id=p.id, baseline_json=json.dumps(p.model_dump(mode='json')))
    db.add(review); db.commit()
    monkeypatch.setattr('app.services.artist_genre_research.research_artist', lambda *a: candidate(genre='Psycore'))
    assert enrich_artist_profiles(db, comparison=True)['updated'] == 1
    db.refresh(p); db.refresh(review)
    assert p.primary_subgenre == 'Forest'
    assert json.loads(review.candidate_json)['primary_subgenre'] == 'Psycore'
    review.confirmed_at=datetime.now(UTC); db.add(review); db.commit()
    assert enrich_artist_profiles(db, force=True)['processed'] == 0


def test_accept_candidate_and_manual(client, db):
    p=ArtistProfile(normalized_name='a',canonical_name='A',track_count=2,primary_subgenre='old')
    db.add(p);db.commit()
    db.add(ArtistReview(artist_id=p.id,baseline_json='{}',candidate_json=json.dumps({'primary_subgenre':'new'}),state='ready'));db.commit()
    result=client.post(f'/api/artists/{p.id}/review',json={'choice':'candidate'})
    assert result.status_code==200 and result.json()['primary_subgenre']=='new'
    result=client.post(f'/api/artists/{p.id}/review',json={'choice':'manual','subgenre':'Corrected'})
    assert result.json()['primary_subgenre']=='Corrected'
    assert client.post(f'/api/artists/{p.id}/review',json={'choice':'manual','subgenre':' '}).status_code==422


def test_snapshot_and_repeated_start_preserve_baseline(client, db, monkeypatch):
    from pathlib import Path

    from sqlmodel import select

    from app.models import Job
    p=ArtistProfile(normalized_name='a',canonical_name='A',track_count=2,primary_subgenre='old')
    db.add(p);db.commit()
    monkeypatch.setattr('app.api.artists.llm_client.is_configured',lambda:True)
    monkeypatch.setattr('app.api.artists.worker.start_artist_enrich',lambda *a:None)
    response=client.post('/api/artists/compare')
    assert response.status_code==200
    snapshot=json.loads(Path(response.json()['snapshot']).read_text())
    assert snapshot[0]['primary_subgenre']=='old'
    assert client.post('/api/artists/compare').status_code==409
    job=db.get(Job,response.json()['job']['id']);job.status='done';db.add(job);db.commit()
    assert client.post('/api/artists/compare').status_code==200
    assert len(db.exec(select(ArtistReview)).all())==1


def test_accept_researched_genre_preserves_numeric_fields_and_seals(client, db):
    from sqlmodel import select

    from app.models import AuditLog
    p=ArtistProfile(normalized_name='target',canonical_name='Target',track_count=4,
                    primary_subgenre='Forest',typical_bpm_min=155,typical_bpm_max=170,
                    energy_min=7,energy_max=9,set_role_hints_json='["peak"]')
    db.add(p);db.commit()
    finding=candidate()
    finding['typical_bpm_min']=80
    finding['energy_max']=1
    db.add(ArtistReview(artist_id=p.id,baseline_json=json.dumps(p.model_dump(mode='json')),
                       candidate_json=json.dumps(finding),state='ready'));db.commit()
    response=client.post(f'/api/artists/{p.id}/review',json={'choice':'candidate'})
    assert response.status_code==200
    value=response.json()
    assert value['primary_subgenre']=='Hi-Tech' and value['research']['status']=='classified'
    assert value['typical_bpm_min']==155 and value['typical_bpm_max']==170
    assert value['energy_min']==7 and value['energy_max']==9
    assert value['set_role_hints_json']=='["peak"]' and value['canonical_name']=='Target'
    assert value['research_pending'] is False and value['needs_review'] is False
    db.expire_all()
    review=db.get(ArtistReview,p.id)
    assert review.state=='confirmed' and review.confirmed_at and review.confirmed_choice=='candidate'
    assert len(db.exec(select(AuditLog)).all())==1
    assert enrich_artist_profiles(db,force=True)['processed']==0


def test_unresolved_and_outside_list_cannot_be_auto_accepted(client, db):
    for index,status in enumerate(['unresolved','outside_list']):
        p=ArtistProfile(normalized_name=f'a{index}',canonical_name=f'A{index}',track_count=2,primary_subgenre='Keep')
        db.add(p);db.commit()
        db.add(ArtistReview(artist_id=p.id,baseline_json='{}',state='ready',candidate_json=json.dumps(candidate(status))));db.commit()
        response=client.post(f'/api/artists/{p.id}/review',json={'choice':'candidate'})
        assert response.status_code==409
        db.expire_all()
        assert db.get(ArtistProfile,p.id).primary_subgenre=='Keep'
        assert db.get(ArtistReview,p.id).confirmed_at is None
    manual=client.post(f'/api/artists/{p.id}/review',json={'choice':'manual','subgenre':'Glitch-Hop'})
    assert manual.status_code==200 and manual.json()['primary_subgenre']=='Glitch-Hop'
    assert manual.json()['research']['sources'][0]['url']=='https://example.org/artist'
    assert manual.json()['research']['manual_genre']=='Glitch-Hop'
    assert manual.json()['confidence_label']=='unknown'
    assert db.get(ArtistReview,p.id).confirmed_at is not None


def test_artist_api_eligibility_and_research_evidence(client,db):
    from datetime import UTC, datetime
    p=ArtistProfile(normalized_name='legacy',canonical_name='Legacy',track_count=3,last_enriched_at=datetime.now(UTC))
    db.add(p);db.commit()
    assert client.get('/api/artists').json()[0]['research_pending'] is True
    finding=candidate()
    db.add(ArtistReview(artist_id=p.id,baseline_json='{}',state='ready',candidate_json=json.dumps(finding)));db.commit()
    value=client.get('/api/artists').json()[0]
    assert value['research_pending'] is False
    assert value['review']['candidate']['research']['sources'][0]['url']=='https://example.org/artist'
    assert client.get('/api/artists/stats').json()['unenriched_artists']==0


def test_artist_status_restores_enrich_jobs_as_well_as_comparison(client,db):
    from app.models import Job
    job=Job(kind='artist_enrich',status='running',message='Researching')
    db.add(job);db.commit()
    value=client.get('/api/artists/comparison-status').json()
    assert value['id']==job.id and value['kind']=='artist_enrich' and value['status']=='running'


def test_confirmation_payload_survives_expiring_sessions(db):
    from app.api.artists import choose_artist_finding
    from app.schemas import ArtistReviewChoice
    p=ArtistProfile(normalized_name='expires',canonical_name='Expires',track_count=2)
    db.add(p);db.commit();artist_id=p.id
    db.add(ArtistReview(artist_id=artist_id,baseline_json='{}',candidate_json=json.dumps(candidate()),state='ready'))
    db.commit()
    db.expire_on_commit=True
    result=choose_artist_finding(artist_id,ArtistReviewChoice(choice='candidate'),db)
    assert result['id']==artist_id and result['canonical_name']=='Expires'
    assert result['primary_subgenre']=='Hi-Tech' and result['research_pending'] is False


def test_genre_by_hand_needs_no_finding_and_no_model(client, db, monkeypatch):
    """An artist that was never researched takes a genre by hand: no AI model, no review row beforehand."""
    monkeypatch.setattr('app.services.llm_client.is_configured', lambda: False)
    p = ArtistProfile(normalized_name='fresh', canonical_name='Fresh', track_count=3)
    placeholder = ArtistProfile(normalized_name='unknown artist', canonical_name='Unknown Artist', track_count=5)
    db.add(p); db.add(placeholder); db.commit()
    # Only the hand choice makes the row: a finding that does not exist cannot be accepted.
    assert client.post(f'/api/artists/{p.id}/review', json={'choice': 'candidate'}).status_code == 404
    assert client.post(f'/api/artists/{p.id}/review', json={'choice': 'current'}).status_code == 404
    assert client.post(f'/api/artists/{p.id}/review', json={'choice': 'manual', 'subgenre': ' '}).status_code == 422
    assert db.get(ArtistReview, p.id) is None
    assert client.post(f'/api/artists/{placeholder.id}/review', json={'choice': 'manual', 'subgenre': 'Forest'}).status_code == 409
    assert db.get(ArtistReview, placeholder.id) is None

    result = client.post(f'/api/artists/{p.id}/review', json={'choice': 'manual', 'subgenre': 'hi-tech'})
    assert result.status_code == 200
    body = result.json()
    assert body['primary_subgenre'] == 'Hi-Tech' and body['scene_cluster'] == 'hi-tech'
    assert body['confirmed'] is True and body['confirmed_genre'] == 'Hi-Tech' and body['research_pending'] is False
    db.expire_all()
    review = db.get(ArtistReview, p.id)
    assert review.state == 'confirmed' and review.confirmed_choice == 'manual' and review.candidate_json is None
    assert json.loads(review.baseline_json)['primary_subgenre'] is None
    # The list serves it as confirmed, and a later research run leaves it alone.
    row = next(item for item in client.get('/api/artists').json() if item['id'] == p.id)
    assert row['confirmed_genre'] == 'Hi-Tech' and row['review']['state'] == 'confirmed'
    monkeypatch.setattr('app.services.artist_genre_research.research_artist', lambda *a: candidate(genre='Psycore'))
    assert enrich_artist_profiles(db, force=True)['processed'] == 0

    # A genre outside the list is kept as written.
    other = ArtistProfile(normalized_name='other', canonical_name='Other', track_count=2)
    db.add(other); db.commit()
    body = client.post(f'/api/artists/{other.id}/review', json={'choice': 'manual', 'subgenre': ' Dub Techno '}).json()
    assert body['primary_subgenre'] == 'Dub Techno' and body['confirmed_genre'] == 'Dub Techno'


def test_a_placeholder_credit_never_takes_a_genre(client, db):
    """«Various Artists» and its kin are refused with a review row or without one, and the list says which they are."""
    from app.services.artist_intelligence import PLACEHOLDER_ARTISTS
    real = ArtistProfile(normalized_name='real', canonical_name='Real', track_count=2)
    db.add(real)
    rows = {}
    for name in sorted(PLACEHOLDER_ARTISTS):
        rows[name] = ArtistProfile(normalized_name=name, canonical_name=name, track_count=4)
        db.add(rows[name])
    db.commit()
    # The row the old compare run wrote for every placeholder, one with a finding too.
    skipped, ready = rows['various artists'], rows['act:va']
    db.add(ArtistReview(artist_id=skipped.id, baseline_json='{}', state='skipped'))
    db.add(ArtistReview(artist_id=ready.id, baseline_json='{}', state='ready',
                        candidate_json=json.dumps({'primary_subgenre': 'Forest'})))
    db.commit()
    for row in rows.values():
        for body in ({'choice': 'manual', 'subgenre': 'Forest'}, {'choice': 'candidate'}, {'choice': 'current'}):
            # Without a review row only the hand choice gets past the 404 the other choices always had.
            refused = 409 if row in (skipped, ready) or body['choice'] == 'manual' else 404
            assert client.post(f'/api/artists/{row.id}/review', json=body).status_code == refused, (row.normalized_name, body)
    db.expire_all()
    for row in rows.values():
        assert db.get(ArtistProfile, row.id).primary_subgenre is None
    assert db.get(ArtistReview, skipped.id).state == 'skipped' and db.get(ArtistReview, ready.id).state == 'ready'
    assert db.get(ArtistReview, rows['unknown'].id) is None
    served = {item['normalized_name']: item['placeholder'] for item in client.get('/api/artists').json()}
    assert served['real'] is False and all(served[name] is True for name in rows)
    assert client.get(f'/api/artists/{skipped.id}').json()['placeholder'] is True


def test_a_confirmed_genre_is_corrected_by_hand(client, db, monkeypatch):
    """«Διόρθωση»: the hand choice again on a confirmed artist keeps it confirmed, keeps a model's finding and its
    sources, drops the old genre's scene cluster, and the tracks' default sub-genre follows."""
    from sqlmodel import select

    from app.models import AuditLog
    from app.services.artist_intelligence import confirmed_substyles
    monkeypatch.setattr('app.services.llm_client.is_configured', lambda: False)
    # Set by hand first, then corrected.
    hand = ArtistProfile(normalized_name='hand', canonical_name='Hand', track_count=3)
    db.add(hand); db.commit()
    assert client.post(f'/api/artists/{hand.id}/review', json={'choice': 'manual', 'subgenre': 'Hi-Tech'}).status_code == 200
    assert confirmed_substyles(db, ['hand']) == {'hand': 'hi-tech'}
    body = client.post(f'/api/artists/{hand.id}/review', json={'choice': 'manual', 'subgenre': 'forest'}).json()
    assert body['primary_subgenre'] == 'Forest' and body['scene_cluster'] == 'forest'
    assert body['confirmed'] is True and body['confirmed_genre'] == 'Forest' and body['research_pending'] is False
    db.expire_all()
    review = db.get(ArtistReview, hand.id)
    assert review.state == 'confirmed' and review.confirmed_choice == 'manual' and review.candidate_json is None
    assert confirmed_substyles(db, ['hand']) == {'hand': 'forest'}
    # A genre outside the list is kept as written and leaves no scene cluster of the old genre behind.
    body = client.post(f'/api/artists/{hand.id}/review', json={'choice': 'manual', 'subgenre': ' Dub Techno '}).json()
    assert body['primary_subgenre'] == 'Dub Techno' and body['scene_cluster'] == 'unknown / mixed'
    assert body['confirmed_genre'] == 'Dub Techno'
    db.expire_all()
    assert confirmed_substyles(db, ['hand']) == {'hand': 'Dub Techno'}
    assert len(db.exec(select(AuditLog).where(AuditLog.entity_id == hand.id)).all()) == 3

    # A model's finding the owner confirmed: the correction keeps the finding, its sources and the numbers.
    found = ArtistProfile(normalized_name='found', canonical_name='Found', track_count=4, typical_bpm_min=145)
    db.add(found); db.commit()
    db.add(ArtistReview(artist_id=found.id, baseline_json='{}', state='ready', candidate_json=json.dumps(candidate())))
    db.commit()
    assert client.post(f'/api/artists/{found.id}/review', json={'choice': 'candidate'}).json()['primary_subgenre'] == 'Hi-Tech'
    body = client.post(f'/api/artists/{found.id}/review', json={'choice': 'manual', 'subgenre': 'Darkpsy'}).json()
    assert body['primary_subgenre'] == 'Darkpsy' and body['scene_cluster'] == 'darkpsy'
    assert body['research']['sources'][0]['url'] == 'https://example.org/artist'
    assert body['research']['status'] == 'classified' and body['research']['manual_genre'] == 'Darkpsy'
    assert body['typical_bpm_min'] == 145 and body['confirmed'] is True
    db.expire_all()
    review = db.get(ArtistReview, found.id)
    assert review.state == 'confirmed' and review.confirmed_choice == 'manual'
    assert json.loads(review.candidate_json)['primary_subgenre'] == 'Hi-Tech'  # the finding itself is kept
    monkeypatch.setattr('app.services.artist_genre_research.research_artist', lambda *a: candidate(genre='Psycore'))
    assert enrich_artist_profiles(db, force=True)['processed'] == 0

    # A placeholder an older build confirmed is still refused.
    va = ArtistProfile(normalized_name='various artists', canonical_name='Various Artists', track_count=9, primary_subgenre='Forest')
    db.add(va); db.commit()
    db.add(ArtistReview(artist_id=va.id, baseline_json='{}', state='confirmed', confirmed_choice='manual', confirmed_at=datetime.now(UTC)))
    db.commit()
    assert client.post(f'/api/artists/{va.id}/review', json={'choice': 'manual', 'subgenre': 'Darkpsy'}).status_code == 409
    db.expire_all()
    assert db.get(ArtistProfile, va.id).primary_subgenre == 'Forest'


def test_a_one_track_artist_takes_a_genre_by_hand(client, db, monkeypatch):
    """«1 κομμάτι»: an artist with one track takes a genre by hand and a «Διόρθωση», stays in the one-track list
    (the two-or-more lists and their counts do not change), and research still never takes it."""
    from app.services.artist_intelligence import confirmed_substyles, research_again_pending, research_pending
    monkeypatch.setattr('app.services.llm_client.is_configured', lambda: False)
    solo = ArtistProfile(normalized_name='solo', canonical_name='Solo', track_count=1)
    pair = ArtistProfile(normalized_name='pair', canonical_name='Pair', track_count=2)
    va = ArtistProfile(normalized_name='various artists', canonical_name='Various Artists', track_count=1)
    db.add(solo); db.add(pair); db.add(va); db.commit()
    stats_before = client.get('/api/artists/stats').json()

    body = client.post(f'/api/artists/{solo.id}/review', json={'choice': 'manual', 'subgenre': 'forest'}).json()
    assert body['primary_subgenre'] == 'Forest' and body['scene_cluster'] == 'forest'
    assert body['confirmed'] is True and body['confirmed_genre'] == 'Forest' and body['research_pending'] is False
    assert confirmed_substyles(db, ['solo']) == {'solo': 'forest'}
    # Corrected afterwards, as on a card.
    body = client.post(f'/api/artists/{solo.id}/review', json={'choice': 'manual', 'subgenre': 'Darkpsy'}).json()
    assert body['confirmed_genre'] == 'Darkpsy' and body['scene_cluster'] == 'darkpsy'
    db.expire_all()
    review = db.get(ArtistReview, solo.id)
    assert review.state == 'confirmed' and review.confirmed_choice == 'manual'

    # It stays in «1 κομμάτι», marked confirmed; the two-or-more list and the counts are as before.
    single = client.get('/api/artists', params={'min_track_count': 1, 'max_track_count': 1, 'limit': 0}).json()
    row = next(item for item in single if item['id'] == solo.id)
    assert row['confirmed'] is True and row['confirmed_genre'] == 'Darkpsy' and row['review']['state'] == 'confirmed'
    main = client.get('/api/artists', params={'min_track_count': 2, 'limit': 0}).json()
    assert [item['id'] for item in main] == [pair.id]
    assert client.get('/api/artists/stats').json() == stats_before

    # Research and «Νέα έρευνα για όλους» never take a one-track artist.
    profile = db.get(ArtistProfile, solo.id)
    assert research_pending(profile, review) is False and research_again_pending(profile, review, 'any-model') is False
    seen = []
    monkeypatch.setattr('app.services.artist_genre_research.research_artist', lambda p, *a: seen.append(p['id']) or candidate())
    enrich_artist_profiles(db, force=True)
    assert solo.id not in seen and pair.id in seen

    # A one-track placeholder credit is still refused.
    assert client.post(f'/api/artists/{va.id}/review', json={'choice': 'manual', 'subgenre': 'Forest'}).status_code == 409
    assert db.get(ArtistReview, va.id) is None
