"""Qdrant search over an index rebuilt from the SQLite corpus."""
import hashlib
import json
import logging
import math
import os
from functools import lru_cache
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from backend.storage import corpus, evidence_by_ids, lexical_search, strategy

logger = logging.getLogger(__name__)
MODEL = "intfloat/multilingual-e5-small"
MODEL_REVISION = "fd1525a9fd15316a2d503bf26ab031a61d056e98"
MODEL_ID = f"{MODEL}@{MODEL_REVISION}"
MODES = ("sqlite", "bm25", "dense", "hybrid")


@lru_cache(maxsize=1)
def encoder():
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    local_path = os.getenv("ODISHA_E5_PATH")
    downloaded_model = Path(__file__).with_name("source-downloads") / "e5"
    if not local_path and (downloaded_model / "model.safetensors").is_file():
        local_path = str(downloaded_model)
    if local_path:
        return SentenceTransformer(local_path, device="cpu", local_files_only=True)
    return SentenceTransformer(MODEL, revision=MODEL_REVISION, device="cpu")


def embedding_inputs(text, prefix, model):
    value = f"{prefix}: {text}"
    if len(model.tokenizer(value, truncation=False, verbose=False)["input_ids"]) <= model.max_seq_length:
        return [value]
    midpoint = len(text) // 2
    split = text.rfind(" ", 1, midpoint + 1)
    if split < 1:
        split = midpoint
    return embedding_inputs(text[:split], prefix, model) + embedding_inputs(text[split:].lstrip(), prefix, model)


def embeddings(texts, prefix):
    model = encoder()
    windows = [embedding_inputs(text, prefix, model) for text in texts]
    encoded = iter(model.encode([value for group in windows for value in group], normalize_embeddings=True).tolist())
    vectors = []
    for group in windows:
        parts = [next(encoded) for _ in group]
        if len(parts) == 1:
            vectors.append(parts[0])
            continue
        pooled = [sum(column) for column in zip(*parts)]
        norm = math.hypot(*pooled) or 1
        vectors.append([value / norm for value in pooled])
    return vectors


def request(method, path, data=None, timeout=4):
    origin = os.getenv("QDRANT_URL", "http://127.0.0.1:6333").rstrip("/")
    headers = {"Content-Type": "application/json"}
    key = os.getenv("QDRANT_API_KEY")
    if key:
        headers["api-key"] = key
    req = Request(origin + path, json.dumps(data).encode() if data is not None else None,
                  headers=headers, method=method)
    with urlopen(req, timeout=timeout) as response:
        return json.load(response)["result"]


def revision(db):
    row = db.execute("SELECT value FROM settings WHERE key='corpus_revision'").fetchone()
    return row[0] if row else "seed"


def index_key(variant):
    return f"qdrant:{variant}"


def seed_bm25_alias(db, variant):
    if revision(db) != "seed":
        raise ValueError("The managed BM25 index requires the checked-in seed catalog")
    digest = hashlib.sha256(b"odisha-bm25-v1\n")
    for row in corpus(db, variant):
        digest.update(row["data"].encode("utf-8") + b"\n")
    return f"odisha_seed_bm25_{variant}_{digest.hexdigest()[:20]}"


def create_body_index(path):
    request("PUT", path + "/index?wait=true", {
        "field_name": "body",
        "field_schema": {"type": "text", "tokenizer": "word", "lowercase": True, "scoring": True},
    })


def point_payload(item):
    return {
        **{key: item[key] for key in ("id", "scheme_id", "jurisdiction", "version")},
        "body": "\n".join([item["title"], *item.get("aliases", []), item["topic"], item["text"]]),
    }


def publish_seed_bm25(db, variant):
    alias = seed_bm25_alias(db, variant)
    rows = list(corpus(db, variant))
    try:
        request("GET", f"/collections/{alias}")
    except HTTPError as error:
        with error:
            if error.code != 404:
                raise
    else:
        count = request("POST", f"/collections/{alias}/points/count", {"exact": True})["count"]
        if count != len(rows):
            raise ValueError("The published BM25 index has an unexpected point count")
        return alias

    name = f"odisha_bm25_{uuid4().hex[:16]}"
    path = f"/collections/{name}"
    request("PUT", path, {"vectors": {}})
    try:
        create_body_index(path)
        for field in ("scheme_id", "jurisdiction", "version"):
            request("PUT", path + "/index?wait=true", {"field_name": field, "field_schema": "keyword"})
        for offset in range(0, len(rows), 32):
            batch = rows[offset:offset + 32]
            points = [
                {"id": offset + number, "vector": {}, "payload": point_payload(json.loads(row["data"]))}
                for number, row in enumerate(batch, 1)
            ]
            request("PUT", path + "/points?wait=true", {"points": points}, timeout=30)
        count = request("POST", path + "/points/count", {"exact": True})["count"]
        if count != len(rows):
            raise ValueError("The new BM25 index has an unexpected point count")
    except Exception:
        try:
            request("DELETE", path)
        except (OSError, ValueError):
            logger.warning("Could not clean up incomplete BM25 collection %s", name)
        raise
    request("POST", "/collections/aliases", {
        "actions": [{"create_alias": {"collection_name": name, "alias_name": alias}}],
    })
    return alias


def rebuild(db, variant):
    current = revision(db)
    rows = list(corpus(db, variant))
    name = f"odisha_{uuid4().hex[:16]}"
    path = f"/collections/{name}"
    request("PUT", path, {"vectors": {"dense": {"size": 384, "distance": "Cosine"}}})
    create_body_index(path)
    for offset in range(0, len(rows), 32):
        batch = [point_payload(json.loads(row["data"])) for row in rows[offset:offset + 32]]
        vectors = embeddings([item["body"] for item in batch], "passage")
        points = [
            {"id": offset + number, "vector": {"dense": vector},
             "payload": item}
            for number, (item, vector) in enumerate(zip(batch, vectors), 1)
        ]
        request("PUT", path + "/points?wait=true", {"points": points}, timeout=30)
    db.execute("BEGIN IMMEDIATE")
    if revision(db) != current:
        raise ValueError("The corpus changed during indexing. Rebuild using the latest import.")
    db.execute("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
               (index_key(variant), json.dumps({"collection": name, "revision": current, "model": MODEL_ID})))
    return name


def qdrant_search(db, question, variant, mode, filters=None, limit=5):
    if mode == "bm25" and os.getenv("ODISHA_QDRANT_SEED_INDEX") == "1":
        collection = seed_bm25_alias(db, variant)
    else:
        row = db.execute("SELECT value FROM settings WHERE key=?", (index_key(variant),)).fetchone()
        index = json.loads(row[0]) if row else {}
        if index.get("revision") != revision(db) or index.get("model") != MODEL_ID:
            raise ValueError("Qdrant index is missing or stale")
        collection = index["collection"]
    path = f"/collections/{collection}"
    if mode != "bm25" and not encoder.cache_info().currsize:
        request("GET", path)
    conditions = [{"key": key, "match": {"value": value}} for key, value in (filters or {}).items()]
    common = {"filter": {"must": conditions}} if conditions else {}
    lexical = {"query": {"text": question}, "using": "body", **common}
    dense = {"query": embeddings([question], "query")[0], "using": "dense", **common} if mode != "bm25" else None
    if mode == "hybrid":
        query = {"prefetch": [{**branch, "limit": 20} for branch in (lexical, dense)], "query": {"fusion": "rrf"}}
    else:
        query = lexical if mode == "bm25" else dense
    result = request("POST", path + "/points/query",
                     {**query, "limit": limit, "with_payload": ["id"]})
    return evidence_by_ids(db, [point["payload"]["id"] for point in result["points"]])


def search(db, question, filters=None):
    variant = strategy()
    mode = os.getenv("ODISHA_SEARCH_MODE", "auto")
    if mode == "auto":
        indexed = db.execute("SELECT 1 FROM settings WHERE key=?", (index_key(variant),)).fetchone()
        mode = "hybrid" if indexed else "sqlite"
    if mode not in MODES:
        raise ValueError(f"Unknown search mode: {mode}")
    if not question.strip():
        return [], "keyword", False
    if mode != "sqlite":
        try:
            return qdrant_search(db, question, variant, mode, filters), mode, False
        except (OSError, ValueError, KeyError, TypeError, ImportError, RuntimeError) as error:
            logger.warning("Policy search fell back to SQLite (%s)", type(error).__name__)
    return lexical_search(db, question, variant, filters), "keyword", mode != "sqlite"
