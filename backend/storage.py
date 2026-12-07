"""Persistent scheme catalog, extracted documents, and lexical index."""
import hashlib
import json
import os
import re
import sqlite3
from contextlib import contextmanager
from pathlib import Path

STRATEGIES = ("fixed", "paragraph", "section")
SEED = Path(__file__).with_name("policies.json")
CATALOG_UPDATES = Path(__file__).with_name("catalog_updates.json")
FILTERS = ("scheme_id", "jurisdiction", "version")


def strategy():
    value = os.getenv("ODISHA_CHUNK_STRATEGY", "section")
    if value not in STRATEGIES:
        raise ValueError(f"Unknown chunk strategy: {value}")
    return value


@contextmanager
def database():
    path = Path(os.getenv("ODISHA_DB", str(SEED.with_name("schemes.sqlite3"))))
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        with db:
            yield db
    finally:
        db.close()


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS schemes (id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY, scheme_id TEXT NOT NULL REFERENCES schemes(id),
            url TEXT NOT NULL, version TEXT NOT NULL, kind TEXT NOT NULL,
            effective_from TEXT, content_hash TEXT NOT NULL,
            imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS pages (
            document_id TEXT REFERENCES documents(id), number INTEGER, text TEXT NOT NULL,
            PRIMARY KEY(document_id, number)
        );
        CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY, strategy TEXT NOT NULL, scheme_id TEXT REFERENCES schemes(id),
            document_id TEXT REFERENCES documents(id), data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS source_imports (
            scheme_id TEXT, url TEXT, version TEXT, status TEXT NOT NULL, error TEXT,
            attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY(scheme_id, url, version)
        );
    """)
    for variant in (*STRATEGIES, "curated"):
        db.execute(f"CREATE VIRTUAL TABLE IF NOT EXISTS lexical_{variant} USING fts5(id UNINDEXED, title, topic, body)")
    seed_catalog(db)
    load_catalog_updates(db)


def seed_catalog(db):
    if db.execute("SELECT 1 FROM settings WHERE key='seeded'").fetchone():
        return
    db.execute("BEGIN IMMEDIATE")
    if db.execute("SELECT 1 FROM settings WHERE key='seeded'").fetchone():
        return
    for policy in json.loads(SEED.read_text(encoding="utf-8")):
        passages = policy.pop("passages")
        policy["jurisdiction"] = "joint" if policy["id"] in {"pmjay-gjay", "mamata-pmmvy"} else (
            "central" if policy["id"] == "pmay-g" else "state"
        )
        policy["aliases"] = []
        write_scheme(db, policy)
        for number, passage in enumerate(passages, 1):
            write_chunk(db, "curated", None, {
                **passage, "id": f"{policy['id']}-{number}", "scheme_id": policy["id"],
                "title": policy["title"], "version": policy["version"], "url": policy["url"],
                "section": passage.get("section", passage["topic"]), "jurisdiction": policy["jurisdiction"],
            })
    db.execute("INSERT INTO settings VALUES ('seeded', '1')")


def load_catalog_updates(db):
    try:
        raw = CATALOG_UPDATES.read_bytes()
    except FileNotFoundError:
        return
    digest = hashlib.sha256(raw).hexdigest()
    query = "SELECT value FROM settings WHERE key='catalog_updates'"
    current = db.execute(query).fetchone()
    if current and current[0] == digest:
        return
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    current = db.execute(query).fetchone()
    if current and current[0] == digest:
        return
    for scheme in json.loads(raw):
        scheme_id = scheme["id"]
        if not re.fullmatch(r"directory-[a-f0-9]{24}", scheme_id):
            raise ValueError("Invalid directory scheme ID in the catalog snapshot")
        existing = db.execute("SELECT data FROM schemes WHERE id=?", (scheme_id,)).fetchone()
        if existing and json.loads(existing[0]) == scheme:
            continue
        write_scheme(db, scheme)
        chunk_id = f"{scheme_id}-listing"
        for variant in (*STRATEGIES, "curated"):
            db.execute(f"DELETE FROM lexical_{variant} WHERE id=?", (chunk_id,))
        db.execute("DELETE FROM chunks WHERE id=?", (chunk_id,))
        write_chunk(db, "curated", None, {
            "id": chunk_id, "scheme_id": scheme_id, "title": scheme["title"],
            "url": scheme["url"], "version": scheme["version"], "jurisdiction": scheme["jurisdiction"],
            "topic": scheme["category"], "section": "Official department listing",
            "text": scheme["description"],
        })
    db.execute("INSERT INTO settings VALUES ('catalog_updates', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
               (digest,))


def write_scheme(db, scheme):
    db.execute("INSERT INTO schemes VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
               (scheme["id"], json.dumps(scheme, ensure_ascii=False)))


def write_chunk(db, variant, document, evidence):
    db.execute("INSERT INTO chunks VALUES (?, ?, ?, ?, ?)",
               (evidence["id"], variant, evidence["scheme_id"], document, json.dumps(evidence, ensure_ascii=False)))
    indexes = (*STRATEGIES, "curated") if variant == "curated" else (variant,)
    for index in indexes:
        insert_lexical(db, index, evidence)


def insert_lexical(db, index, evidence):
    db.execute(f"INSERT INTO lexical_{index} VALUES (?, ?, ?, ?)", (
        evidence["id"], " ".join([evidence["title"], *evidence.get("aliases", [])]),
        evidence["topic"], evidence["text"],
    ))


def catalog(db):
    return [json.loads(row["data"]) for row in db.execute("SELECT data FROM schemes ORDER BY rowid")]


def evidence_by_ids(db, ids):
    placeholders = ",".join("?" for _ in ids)
    rows = db.execute(f"SELECT id, data FROM chunks WHERE id IN ({placeholders})", ids)
    data = {row["id"]: json.loads(row["data"]) for row in rows}
    return [data[item] for item in dict.fromkeys(ids) if item in data]


def corpus(db, variant):
    return db.execute("""
        SELECT id, data, strategy FROM chunks WHERE strategy IN (?, 'curated') ORDER BY id
    """, (variant,))


def lexical_search(db, question, variant, filters=None, limit=5, scope="all"):
    terms = list(dict.fromkeys(re.findall(r"[^\W_]+", question.casefold())))[:48]
    stop = set("a an and are can do does for from how i in is it me my of on or the to what when where which who with you".split())
    terms = [term for term in terms if term not in stop]
    if not terms:
        return []
    match = " OR ".join(f'"{term}"' for term in terms)
    index = "curated" if scope == "curated" else variant
    if index not in (*STRATEGIES, "curated"):
        raise ValueError(f"Unknown chunk strategy: {index}")
    table = f"lexical_{index}"
    conditions = ["chunks.strategy <> 'curated'"] if scope == "documents" else ["1=1"]
    values = [match]
    for key, value in (filters or {}).items():
        if key not in FILTERS:
            raise ValueError(f"Unknown evidence filter: {key}")
        conditions.append("json_extract(chunks.data, ?) = ?")
        values.extend((f"$.{key}", value))
    where = " AND ".join(conditions)
    rows = db.execute(f"""
        SELECT chunks.data FROM {table} JOIN chunks ON chunks.id = {table}.id
        WHERE {table} MATCH ? AND {where}
        ORDER BY bm25({table}, 0, 3, 2, 1), chunks.id LIMIT ?
    """, (*values, limit))
    return [json.loads(row["data"]) for row in rows]
