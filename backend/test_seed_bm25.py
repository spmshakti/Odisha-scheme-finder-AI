import json
import os
import sqlite3
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

from backend.search import MODEL, publish_seed_bm25, publish_seed_index, search
from backend.storage import corpus, initialize


class SeedCloudHybridTests(unittest.TestCase):
    def test_publication_and_queries_delegate_embedding_to_qdrant(self):
        with sqlite3.connect(":memory:") as db, patch.dict(os.environ, {
            "ODISHA_SEARCH_MODE": "hybrid",
            "ODISHA_CHUNK_STRATEGY": "section",
            "ODISHA_QDRANT_SEED_INDEX": "1",
        }), patch("backend.search.request") as request, patch("backend.search.embeddings") as local_embedding:
            db.row_factory = sqlite3.Row
            initialize(db)
            rows = list(corpus(db, "section"))
            passage_id = json.loads(rows[0]["data"])["id"]

            def respond(method, path, payload=None, **kwargs):
                if method == "GET":
                    raise HTTPError(path, 404, "Missing collection", {}, None)
                if path.endswith("/points/count"):
                    return {"count": len(rows)}
                if path.endswith("/points/query"):
                    return {"points": [{"payload": {"id": passage_id}}]}

            request.side_effect = respond
            alias = publish_seed_index(db, "section", dense=True)
            question = "What help can I get paying college fees?"
            evidence, mode, fallback = search(db, question)
            self.assertEqual((mode, fallback, evidence[0]["id"]), ("hybrid", False, passage_id))
            local_embedding.assert_not_called()
            points = next(
                call.args[2]["points"] for call in request.call_args_list
                if call.args[1].endswith("/points?wait=true")
            )
            self.assertEqual(points[0]["vector"], {"dense": {"text": points[0]["payload"]["body"], "model": MODEL}})
            _, path, query = request.call_args.args
            self.assertEqual(path, f"/collections/{alias}/points/query")
            self.assertEqual(query["query"], {"fusion": "rrf"})
            self.assertEqual(query["prefetch"][1]["query"], {"text": question, "model": MODEL})


@unittest.skipUnless(os.getenv("ODISHA_TEST_QDRANT") == "1", "requires disposable Qdrant")
class SeedBm25IntegrationTests(unittest.TestCase):
    def test_published_index_survives_recreating_the_local_database(self):
        with sqlite3.connect(":memory:") as publisher:
            publisher.row_factory = sqlite3.Row
            initialize(publisher)
            alias = publish_seed_bm25(publisher, "section")
            self.assertEqual(publish_seed_bm25(publisher, "section"), alias)
        with sqlite3.connect(":memory:") as replica, patch.dict(os.environ, {
            "ODISHA_SEARCH_MODE": "bm25",
            "ODISHA_CHUNK_STRATEGY": "section",
            "ODISHA_QDRANT_SEED_INDEX": "1",
        }):
            replica.row_factory = sqlite3.Row
            initialize(replica)
            filters = {"scheme_id": "ug-merit"}
            evidence, mode, fallback = search(replica, "Medhabruti scholarship marks", filters)
            self.assertEqual((mode, fallback), ("bm25", False))
            self.assertTrue(evidence)
            self.assertEqual({item["scheme_id"] for item in evidence}, {"ug-merit"})
            # With a fresh alias namespace, the same question falls back to SQLite.
            with patch.dict(os.environ, {"ODISHA_CHUNK_STRATEGY": "fixed"}):
                evidence, mode, fallback = search(replica, "Medhabruti scholarship marks", filters)
            self.assertEqual((mode, fallback), ("keyword", True))
            self.assertTrue(evidence)
