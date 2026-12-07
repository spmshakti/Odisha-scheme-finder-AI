"""Import policy sources, rebuild Qdrant, and benchmark retrieval."""
import argparse
import json
import math
import re
import sqlite3
import statistics
from pathlib import Path
from time import perf_counter
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from backend.ingestion import import_policy
from backend.search import MODES, publish_seed_index, qdrant_search, rebuild
from backend.storage import STRATEGIES, catalog, corpus, database, initialize, lexical_search, strategy

MAX_BYTES = 32_000_000


def official(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and (parts.hostname or "").endswith((".gov.in", ".nic.in"))


class OfficialRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not official(newurl):
            raise ValueError("Policy source redirected outside official government domains")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(entry, root):
    target = root / entry["file"]
    if not target.resolve().is_relative_to(root.resolve()):
        raise ValueError("Download path must stay inside the manifest directory")
    if target.is_file():
        return
    if not official(entry["url"]):
        raise ValueError("Expected an official HTTPS source")
    opener = build_opener(OfficialRedirects())
    with opener.open(Request(entry["url"], headers={"User-Agent": "OdishaSchemeFinder/1.0"}), timeout=12) as response:
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Policy document exceeds the download limit")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(raw)


def import_manifest(path, download_missing):
    manifest = json.loads(path.read_text(encoding="utf-8"))
    failed = 0
    attempts = []
    for entry in manifest:
        reason = None
        try:
            if download_missing:
                download(entry, path.parent)
            status = "imported" if import_policy(entry, path.parent) else "unchanged"
        except Exception as error:
            failed += 1
            reason = f"{type(error).__name__}: {error}"
            status = "needs review"
        attempts.append((entry["scheme_id"], entry["url"], entry["version"], status, reason))
        print(f"{entry['scheme_id']} | {status}" + (f" ({reason})" if reason else ""))
    with database() as db:
        initialize(db)
        db.executemany("""
            INSERT INTO source_imports(scheme_id, url, version, status, error)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(scheme_id, url, version) DO UPDATE SET
                status=excluded.status, error=excluded.error, attempted_at=CURRENT_TIMESTAMP
        """, attempts)
        print(json.dumps({
            "catalog_entries": len(catalog(db)),
            "manifest_schemes": len({item["scheme_id"] for item in manifest}),
            "schemes_with_imported_documents": db.execute("SELECT COUNT(DISTINCT scheme_id) FROM documents").fetchone()[0],
            "documents": db.execute("SELECT COUNT(*) FROM documents").fetchone()[0],
            "sources_needing_review": failed,
        }))
    return int(bool(failed))


def normalize(value):
    return " ".join(re.findall(r"\w+", value.casefold()))


def matches(item, label):
    if "citation_id" in label:
        return item["id"] == label["citation_id"]
    return (
        all(item.get(key) == label[key] for key in ("scheme_id", "version", "document_id", "url", "source_unit") if key in label)
        and normalize(label["span"]) in normalize(item["text"])
    )


def evaluate(db, questions, variant, mode, scope):
    rows = [json.loads(row["data"]) for row in corpus(db, variant)
            if scope != "curated" or row["strategy"] == "curated"]
    details = []
    for case in questions:
        start = perf_counter()
        filters = case.get("filters")
        if mode == "sqlite":
            found = lexical_search(db, case["question"], variant, filters, scope=scope)
        else:
            found = qdrant_search(db, case["question"], variant, mode, filters)
        elapsed = (perf_counter() - start) * 1000
        labels = case["evidence"]
        hits = [[matches(item, label) for label in labels] for item in found]
        details.append({
            "question": case["question"], "group": case["group"],
            "first_relevant_rank": next((rank for rank, hit in enumerate(hits, 1) if any(hit)), None),
            "recall_at_5": sum(any(hit[i] for hit in hits) for i in range(len(labels))) / len(labels) if labels else None,
            "labels_in_index": sum(any(matches(item, label) for item in rows) for label in labels),
            "label_count": len(labels),
            "unanswerable_returned_candidates": bool(found) if not labels else None,
            "latency_ms": elapsed, "retrieved_ids": [item["id"] for item in found],
        })
    return {
        "strategy": variant, "mode": mode, "scope": scope, "overall": metrics(details),
        "chunk_count": len(rows),
        "median_chunk_words": statistics.median(len(item["text"].split()) for item in rows) if rows else None,
        "by_group": {group: metrics([item for item in details if item["group"] == group])
                     for group in sorted({item["group"] for item in details})},
        "questions": details,
    }


def metrics(details):
    answerable = [item for item in details if item["recall_at_5"] is not None]
    unknown = [item for item in details if item["unanswerable_returned_candidates"] is not None]
    latencies = sorted(item["latency_ms"] for item in details)
    return {
        "recall_at_5": statistics.mean(item["recall_at_5"] for item in answerable) if answerable else None,
        "mean_reciprocal_rank": statistics.mean(1 / (item["first_relevant_rank"] or math.inf)
                                               for item in answerable) if answerable else None,
        "p95_ms": latencies[math.ceil(len(latencies) * .95) - 1],
        "unanswerable_with_candidates": sum(item["unanswerable_returned_candidates"] for item in unknown),
        "labels_in_index": sum(item["labels_in_index"] for item in details),
        "label_count": sum(item["label_count"] for item in details),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    importer = commands.add_parser("import")
    importer.add_argument("manifest", type=Path)
    importer.add_argument("--download", action="store_true")
    indexer = commands.add_parser("index")
    indexer.add_argument("--strategy", choices=STRATEGIES, default=strategy())
    seed_indexer = commands.add_parser("index-seed-bm25")
    seed_indexer.add_argument("--strategy", choices=STRATEGIES, default=strategy())
    hybrid_indexer = commands.add_parser("index-seed-hybrid")
    hybrid_indexer.add_argument("--strategy", choices=STRATEGIES, default=strategy())
    benchmark = commands.add_parser("benchmark")
    benchmark.add_argument("questions", type=Path)
    benchmark.add_argument("--strategy", choices=STRATEGIES, default=strategy())
    benchmark.add_argument("--compare-chunks", action="store_true")
    benchmark.add_argument("--modes", nargs="+", choices=MODES, default=["sqlite"])
    args = parser.parse_args()
    if args.command == "import":
        return import_manifest(args.manifest, args.download)
    if args.command == "benchmark" and args.compare_chunks and args.modes != ["sqlite"]:
        parser.error("--compare-chunks requires SQLite BM25")
    if args.command == "index":
        with database() as db:
            initialize(db)
        with database() as db:
            print(rebuild(db, args.strategy))
        return 0
    if args.command in ("index-seed-bm25", "index-seed-hybrid"):
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            initialize(db)
            print(publish_seed_index(db, args.strategy, dense=args.command == "index-seed-hybrid"))
        return 0
    questions = json.loads(args.questions.read_text(encoding="utf-8"))
    if not questions:
        parser.error("Provide at least one benchmark question")
    runs = []
    with database() as db:
        initialize(db)
    with database() as db:
        db.execute("BEGIN")
        if args.compare_chunks:
            runs.append(evaluate(db, questions, args.strategy, "sqlite", "curated"))
            for variant in STRATEGIES:
                runs.append(evaluate(db, questions, variant, "sqlite", "all"))
        else:
            for mode in args.modes:
                runs.append(evaluate(db, questions, args.strategy, mode, "all"))
    print(json.dumps(runs, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
