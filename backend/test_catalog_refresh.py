import json
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

from backend.catalog_refresh import refresh_snapshot
from backend.catalog_trigger import request_catalog_refresh
from backend.search import revision, seed_index_alias
from backend.storage import catalog, initialize, lexical_search


def directory_page(title, link="/example-policy"):
    return f"""<table>
      <tr><th>Sr. No.</th><th>Title</th><th>Download/Details</th></tr>
      <tr><td>1</td><td>{title}</td><td><a href="{link}">Details</a></td></tr>
      <tr><td>2</td><td>External listing</td><td><a href="https://example.com/scheme">Details</a></td></tr>
      <tr><td>3</td><td>Sudakshya Scheme</td><td><a href="/sudakshya">Details</a></td></tr>
    </table>"""


class CatalogRefreshTests(unittest.TestCase):
    def test_refresh_ingests_once_and_updates_the_same_search_entry(self):
        with tempfile.TemporaryDirectory() as temp, sqlite3.connect(":memory:") as db:
            snapshot = Path(temp) / "updates.json"
            db.row_factory = sqlite3.Row
            with patch("backend.storage.CATALOG_UPDATES", snapshot):
                initialize(db)
                db.commit()
                original = seed_index_alias(db, "section", dense=True)
                original_revision = revision(db)
                self.assertEqual(refresh_snapshot(snapshot, lambda _: directory_page("Weaving Grant")), (1, True))
                self.assertEqual(refresh_snapshot(snapshot, lambda _: directory_page("Weaving Grant")), (0, False))
                initialize(db)
                db.commit()
                refreshed = seed_index_alias(db, "section", dense=True)
                self.assertNotEqual(refreshed, original)
                self.assertNotEqual(revision(db), original_revision)
                new_scheme, = [item for item in catalog(db) if item["id"].startswith("directory-")]
                self.assertEqual(new_scheme["title"], "Weaving Grant")
                self.assertEqual(lexical_search(db, "Weaving", "section")[0]["scheme_id"], new_scheme["id"])
                self.assertEqual(refresh_snapshot(snapshot, lambda _: directory_page("Handloom Grant")), (0, True))
                initialize(db)
                renamed, = [item for item in catalog(db) if item["id"].startswith("directory-")]
                self.assertEqual((renamed["id"], renamed["title"]), (new_scheme["id"], "Handloom Grant"))
                self.assertNotEqual(seed_index_alias(db, "section", dense=True), refreshed)
                self.assertFalse(any(item["scheme_id"] == new_scheme["id"]
                                     for item in lexical_search(db, "Weaving", "section")))

    def test_broken_directories_keep_the_last_snapshot(self):
        with tempfile.TemporaryDirectory() as temp:
            snapshot = Path(temp) / "updates.json"
            refresh_snapshot(snapshot, lambda _: directory_page("Weaving Grant"))
            with self.assertLogs("backend.catalog_refresh", level="ERROR"), self.assertRaises(RuntimeError):
                refresh_snapshot(snapshot, lambda _: "<html>Maintenance</html>")
            self.assertEqual(json.loads(snapshot.read_text(encoding="utf-8"))[0]["title"], "Weaving Grant")

    def test_visit_dispatches_only_when_the_refresh_is_due(self):
        for elapsed, status, expected in ((1, "completed", 0), (12, "in_progress", 0), (12, "completed", 1)):
            with self.subTest(elapsed=elapsed, status=status), patch.dict(
                "os.environ", {"ODISHA_CATALOG_REFRESH_TOKEN": "test-token"}
            ), patch("backend.catalog_trigger._check_after", 0), patch("backend.catalog_trigger.httpx.Client") as client:
                http = client.return_value.__enter__.return_value
                response = MagicMock()
                response.json.return_value = {"workflow_runs": [{
                    "status": status, "conclusion": "success",
                    "updated_at": (datetime.now(timezone.utc) - timedelta(hours=elapsed)).isoformat(),
                }]}
                http.get.return_value = response
                request_catalog_refresh()
                request_catalog_refresh()
                self.assertEqual(http.get.call_count, 1)
                self.assertEqual(http.post.call_count, expected)
