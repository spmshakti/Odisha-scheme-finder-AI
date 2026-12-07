"""Qdrant search over an index rebuilt from the SQLite corpus."""
import hashlib
import json
import logging
import math
import os
import re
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
DENSE_VECTORS = {"dense": {"size": 384, "distance": "Cosine"}}


POLICY_QUERY_IGNORE = frozenset("""
a about all am an and any apply application are assistance available be benefit benefits can could details district do does eligibility eligible
find for from get give government help how i in information is it know list looking me my need of odisha on or paying please policy policies
program programmes scheme schemes should support tell than that the their them there these they this to want was what when where
which who will with would you your documents document required requirements needed process receive yojana
""".split())
POLICY_QUERY_EQUIVALENTS = {
    "education": ("college", "undergraduate", "university", "education", "degree", "degrees",
                  "student", "students", "scholarship", "scholarships"),
    "farmer": ("farmer", "farmers", "farming", "cultivator", "cultivators"),
    "housing": ("housing", "house", "houses", "home", "homes"),
    "pension": ("pension", "pensions", "pensioner", "pensioners"),
}
POLICY_QUERY_CANONICAL = {word: topic for topic, words in POLICY_QUERY_EQUIVALENTS.items() for word in words}


def policy_query_terms(text):
    words = re.findall(r"[^\W_]+", text.casefold())
    return {POLICY_QUERY_CANONICAL.get(word, word) for word in words if word not in POLICY_QUERY_IGNORE and not word.isdecimal()}


def policy_query_expansion(question):
    return " ".join(word for topic in sorted(policy_query_terms(question)) for word in POLICY_QUERY_EQUIVALENTS.get(topic, ()))


def discovery_evidence(question, passages, earlier_schemes=(), earlier_questions=()):
    """Require topic overlap independently of the retrieval engine's ranking scale."""
    terms = policy_query_terms(question)
    if not terms:
        terms = policy_query_terms(" ".join(earlier_schemes)) or policy_query_terms(" ".join(earlier_questions))
    if not terms:
        return []
    required_overlap = max(min(2, len(terms)), (len(terms) + 1) // 2)
    accepted = []
    for passage in passages:
        names = [policy_query_terms(name) for name in (passage["title"], *passage.get("aliases", ()))]
        passage_terms = policy_query_terms(f"{passage['topic']} {passage['text']}").union(*names)
        exact_name = any(name <= terms and name.difference(POLICY_QUERY_EQUIVALENTS) for name in names)
        if exact_name or len(passage_terms & terms) >= required_overlap:
            accepted.append(passage)
    return accepted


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
    settings = dict(db.execute("SELECT key, value FROM settings WHERE key IN ('corpus_revision', 'catalog_updates')"))
    current = settings.get("corpus_revision", "seed")
    snapshot = settings.get("catalog_updates")
    return f"{current}:{snapshot}" if snapshot else current


def index_key(variant):
    return f"qdrant:{variant}"


def cloud_embedding(text):
    return {"text": text, "model": MODEL}


def seed_index_alias(db, variant, dense=False):
    if db.execute("SELECT 1 FROM settings WHERE key='corpus_revision' AND value <> 'seed'").fetchone():
        raise ValueError("The managed index requires the checked-in catalog and directory snapshot")
    schema = f"odisha-cloud-hybrid-v1:{MODEL}\n" if dense else "odisha-bm25-v1\n"
    digest = hashlib.sha256(schema.encode())
    for row in corpus(db, variant):
        digest.update(row["data"].encode("utf-8") + b"\n")
    kind = "hybrid" if dense else "bm25"
    return f"odisha_seed_{kind}_{variant}_{digest.hexdigest()[:20]}"


def seed_bm25_alias(db, variant):
    return seed_index_alias(db, variant)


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
    return publish_seed_index(db, variant)


def publish_seed_index(db, variant, dense=False):
    alias = seed_index_alias(db, variant, dense)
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
            raise ValueError("The published index has an unexpected point count")
        return alias

    name = f"odisha_seed_{uuid4().hex[:16]}"
    path = f"/collections/{name}"
    request("PUT", path, {"vectors": DENSE_VECTORS if dense else {}})
    try:
        create_body_index(path)
        for field in ("scheme_id", "jurisdiction", "version"):
            request("PUT", path + "/index?wait=true", {"field_name": field, "field_schema": "keyword"})
        for offset in range(0, len(rows), 32):
            batch = [point_payload(json.loads(row["data"])) for row in rows[offset:offset + 32]]
            points = [
                {"id": offset + number, "vector": {"dense": cloud_embedding(item["body"])} if dense else {},
                 "payload": item}
                for number, item in enumerate(batch, 1)
            ]
            request("PUT", path + "/points?wait=true", {"points": points}, timeout=30)
        count = request("POST", path + "/points/count", {"exact": True})["count"]
        if count != len(rows):
            raise ValueError("The new index has an unexpected point count")
    except Exception:
        try:
            request("DELETE", path)
        except (OSError, ValueError):
            logger.warning("Could not clean up incomplete seed collection %s", name)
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
    request("PUT", path, {"vectors": DENSE_VECTORS})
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
    managed_index = os.getenv("ODISHA_QDRANT_SEED_INDEX") == "1"
    if managed_index:
        collection = seed_index_alias(db, variant, dense=mode != "bm25")
    else:
        row = db.execute("SELECT value FROM settings WHERE key=?", (index_key(variant),)).fetchone()
        index = json.loads(row[0]) if row else {}
        if index.get("revision") != revision(db) or index.get("model") != MODEL_ID:
            raise ValueError("Qdrant index is missing or stale")
        collection = index["collection"]
    path = f"/collections/{collection}"
    if mode != "bm25" and not managed_index and not encoder.cache_info().currsize:
        request("GET", path)
    conditions = [{"key": key, "match": {"value": value}} for key, value in (filters or {}).items()]
    common = {"filter": {"must": conditions}} if conditions else {}
    lexical = {"query": {"text": question}, "using": "body", **common}
    if mode != "bm25":
        vector = cloud_embedding(question) if managed_index else embeddings([question], "query")[0]
        dense = {"query": vector, "using": "dense", **common}
    if mode == "hybrid":
        query = {"prefetch": [{**branch, "limit": 20} for branch in (lexical, dense)], "query": {"fusion": "rrf"}}
    else:
        query = lexical if mode == "bm25" else dense
    result = request("POST", path + "/points/query",
                     {**query, "limit": limit, "with_payload": ["id"]},
                     timeout=15 if managed_index and mode != "bm25" else 4)
    return evidence_by_ids(db, [point["payload"]["id"] for point in result["points"]])


def search(db, question, filters=None, limit=5):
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
            return qdrant_search(db, question, variant, mode, filters, limit=limit), mode, False
        except (OSError, ValueError, KeyError, TypeError, ImportError, RuntimeError) as error:
            logger.warning("Policy search fell back to SQLite (%s)", type(error).__name__)
    return lexical_search(db, question, variant, filters, limit=limit), "keyword", mode != "sqlite"
