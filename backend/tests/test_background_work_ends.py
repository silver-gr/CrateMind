"""A test's background work ends with the test (conftest `_background_work_ends_with_its_test`).

Without it, the analysis child that test_analyze_api.py starts outlived its test by about twenty tests; when it
exited, its monitor asked for a names run in whatever test was running then, and the names queue went on
polling the shared engine for several more tests. A poll inside the `db` fixture's engine swap left the next
test on the previous test's database, which failed on rows it never inserted (UNIQUE on
`tracks.absolute_path`, `artist_profiles.normalized_name`). The two tests run in this order: the first leaves
the names queue waiting behind a job, the second must start without it."""
from __future__ import annotations

from app.jobs import worker
from app.services import names_store


def test_a_test_that_leaves_the_names_queue_waiting(db):
    worker.create_job(db, "scan")  # a pending job holds the run back, so the queue keeps polling after the test
    assert names_store.request_run("left behind", force=True)
    assert names_store._dispatcher is not None and names_store._dispatcher.is_alive()


def test_the_next_test_starts_without_it(db, tmp_path):
    dispatcher = names_store._dispatcher
    assert dispatcher is None or not dispatcher.is_alive()
    assert names_store.run_state()["state"] == "idle"
    assert str(tmp_path) in str(db.get_bind().url)
