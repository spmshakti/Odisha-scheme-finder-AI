import os
import sqlite3
import unittest
from unittest.mock import patch

from backend.search import publish_seed_bm25, search
from backend.storage import initialize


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
