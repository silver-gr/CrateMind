"""The identity library's base tables and its policy row, without any import.

`reconciliation/build_identity.py` (the offline builder) and `services/identity_activation.py` («Ενεργοποίηση» of
«Πηγές») create an identity library from them; `scripts/desktop/generate_schema_contract.py` reads `SCHEMA` from this
file as text. The decision tables are added by `schema_contract.initialize_known_identity_schema`.
"""

SCHEMA = '''
PRAGMA foreign_keys=ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE recordings(id TEXT PRIMARY KEY,title TEXT,status TEXT NOT NULL);
CREATE TABLE entities(id TEXT PRIMARY KEY,service TEXT NOT NULL,title TEXT,artist TEXT,duration_ms REAL,
 local_track_id INTEGER,permalink TEXT,recording_id TEXT REFERENCES recordings(id),status TEXT NOT NULL,
 metadata_json TEXT NOT NULL,normalized_json TEXT NOT NULL);
CREATE INDEX entities_recording ON entities(recording_id);
CREATE INDEX entities_service_status ON entities(service,status);
CREATE INDEX entities_title ON entities(title);
CREATE TABLE candidates(left_id TEXT REFERENCES entities(id),right_id TEXT REFERENCES entities(id),pair_type TEXT NOT NULL,
 score REAL NOT NULL,class TEXT NOT NULL,evidence_json TEXT NOT NULL,PRIMARY KEY(left_id,right_id));
CREATE INDEX candidates_right ON candidates(right_id,class);
CREATE INDEX candidates_class ON candidates(class,score);
CREATE TABLE collections(id TEXT PRIMARY KEY,name TEXT,service TEXT,kind TEXT,track_count INTEGER,provenance_json TEXT NOT NULL);
CREATE TABLE memberships(collection_id TEXT REFERENCES collections(id),position INTEGER NOT NULL,entity_id TEXT REFERENCES entities(id),
 added_at TEXT,source_json TEXT NOT NULL,PRIMARY KEY(collection_id,position));
CREATE INDEX memberships_entity ON memberships(entity_id);
'''

# The `metadata` row `policy`: the identity library never writes to a service or to the catalog.
POLICY = {'version': 1, 'remote_mutations': False, 'production_catalog_mutations': False,
          'acceptance': 'preserved decisions, explicit provider identities, corroborated compatible ISRC; metadata scores are proposals'}
