"""Regression tests for persistent policy evidence and hybrid retrieval."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

from fastapi.testclient import TestClient

from backend.ingestion import import_policy, split_page
from backend.main import DiscoveryRequest, EvidenceFilters, FollowUpContext, Question, app, discover, questions
from backend.search import MODEL_ID, qdrant_search
from backend.scheme_check import SchemeProfile, check_schemes
from backend.storage import STRATEGIES, catalog, database, evidence_by_ids, initialize, lexical_search


class PolicyTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        snapshot = patch("backend.storage.CATALOG_UPDATES", self.root / "catalog_updates.json")
        snapshot.start()
        self.addCleanup(snapshot.stop)
        env = patch.dict(os.environ, {
            "ODISHA_DB": str(self.root / "test.sqlite3"), "ODISHA_SEARCH_MODE": "sqlite",
            "ODISHA_CHUNK_STRATEGY": "paragraph", "GROQ_API_KEY": "",
        })
        env.start()
        self.addCleanup(env.stop)
        self.entry = {
            "scheme_id": "test-support", "version": "Example 2025", "kind": "guideline",
            "url": "https://odisha.gov.in/example", "file": "example.html",
            "scheme": {"title": "Example", "category": "Test", "jurisdiction": "central",
                       "description": "Synthetic test scheme"},
        }
        (self.root / "example.html").write_text(
            "<h2>Eligibility</h2><p>Orchard workers can apply.</p>"
            "<h2>Evidence</h2><p>Keep your payment receipt.</p>", encoding="utf-8"
        )
        with database() as db:
            initialize(db)

    def test_persistent_import_and_rollback(self):
        self.assertTrue(import_policy(self.entry, self.root))
        self.assertFalse(import_policy(self.entry, self.root))
        invalid = {**self.entry, "file": "invalid.html"}
        (self.root / "invalid.html").write_text("<script>no visible text</script>")
        with self.assertRaises(ValueError):
            import_policy(invalid, self.root)
        with database() as db:
            self.assertEqual(len(catalog(db)), 21)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM documents").fetchone()[0], 1)
            self.assertEqual(evidence_by_ids(db, ["ug-merit-2"])[0]["version"], "AY 2022\u201323")
            for variant in STRATEGIES:
                item = lexical_search(db, "orchard", variant, {"jurisdiction": "central"})[0]
                text = db.execute("SELECT text FROM pages WHERE document_id=?", (item["document_id"],)).fetchone()[0]
                self.assertEqual(text[item["start"]:item["end"]], item["text"])
                self.assertEqual(lexical_search(db, "orchard", variant, {"version": "invalid"}), [])

    def test_fixed_overlap_and_section_context(self):
        text = " ".join(f"word{number}" for number in range(300))
        first, second = list(split_page(text, "fixed"))
        self.assertEqual(text[first[0]:first[1]].split()[-40:], text[second[0]:second[1]].split()[:40])
        sections = list(split_page("# Eligibility\n\nOne rule.\n\n# Benefits\n\nOne benefit.", "section"))
        self.assertEqual([item[2] for item in sections], ["Eligibility", "Benefits"])

    def test_api_and_unavailable_index_fallback(self):
        import_policy(self.entry, self.root)
        with patch.dict(os.environ, {"ODISHA_SEARCH_MODE": "hybrid"}):
            result = discover(DiscoveryRequest(question="orchard", filters=EvidenceFilters(jurisdiction="central")))
            self.assertEqual(result["answer"]["search_mode"], "keyword")
            self.assertEqual(result["answer"]["citations"][0]["scheme_id"], "test-support")
            match = next(item for item in result["schemes"] if item["id"] == "test-support")
            self.assertTrue(match["relevant"])
            self.assertIn("Orchard workers can apply.", match["match_evidence"]["excerpt"])
            self.assertEqual(match["match_evidence"]["url"], self.entry["url"])
            self.assertEqual(match["match_evidence"]["version"], self.entry["version"])
            self.assertNotIn("match_evidence", next(item for item in result["schemes"] if item["id"] == "ug-merit"))
            self.assertEqual(result["search"]["failures"][0]["kind"], "unavailable")
            self.assertEqual(questions(Question(question="orchard"))["search_mode"], "keyword")

    def test_first_search_stream_seeds_fresh_database(self):
        with patch.dict(os.environ, {
            "ODISHA_DB": str(self.root / "fresh.sqlite3"), "TAVILY_API_KEY": "",
        }), TestClient(app) as client:
            response = client.post("/discover/stream", json={
                "question": "Support for farmers", "profile": None, "district": None,
            })
        self.assertEqual(response.status_code, 200)
        events = [json.loads(line) for line in response.text.splitlines()]
        self.assertEqual(events[-1]["type"], "result")
        answer = events[-1]["result"]["answer"]
        self.assertEqual(answer["search_mode"], "keyword")
        self.assertTrue(answer["citations"])

    def test_discovery_hides_weak_passages_and_unrelated_profile_matches(self):
        with database() as db:
            passages = evidence_by_ids(db, ["ug-merit-2", "cm-kisan-1"])
        with patch("backend.main.search_policies", return_value=(passages, "hybrid", False)), patch(
            "backend.main.start_web_search", return_value=None
        ):
            result = discover(DiscoveryRequest(question="Help paying for college"))
            self.assertEqual([item["id"] for item in result["schemes"] if item["relevant"]], ["ug-merit"])
            result = discover(DiscoveryRequest(question="Housing assistance for astronauts", profile=SchemeProfile(groups={"student"})))
            self.assertFalse(any(item["relevant"] for item in result["schemes"]))
            self.assertEqual(result["answer"]["citations"], [])

    def test_qdrant_fuses_independent_branches(self):
        with database() as db:
            db.execute("INSERT INTO settings VALUES (?, ?)", (
                "qdrant:paragraph", json.dumps({"collection": "test", "revision": "seed", "model": MODEL_ID})
            ))
            with patch("backend.search.embeddings", return_value=[[0.1] * 384]), patch(
                "backend.search.request", return_value={"points": [{"payload": {"id": "ug-merit-2"}}]}
            ) as call:
                result = qdrant_search(db, "minimum grades", "paragraph", "hybrid", {"jurisdiction": "state"})
                self.assertEqual(result[0]["id"], "ug-merit-2")
                body = call.call_args.args[2]
                self.assertEqual(body["query"], {"fusion": "rrf"})
                self.assertEqual([branch["using"] for branch in body["prefetch"]], ["body", "dense"])
                self.assertTrue(all(branch["limit"] == 20 and branch["filter"] for branch in body["prefetch"]))
            with patch("backend.search.request", side_effect=URLError("offline")):
                with self.assertRaises(URLError):
                    qdrant_search(db, "minimum grades", "paragraph", "bm25")

    def test_import_invalidates_qdrant_revision(self):
        with database() as db:
            db.execute("INSERT INTO settings VALUES (?, ?)", (
                "qdrant:paragraph", json.dumps({"collection": "test", "revision": "seed", "model": MODEL_ID})
            ))
        import_policy(self.entry, self.root)
        with database() as db, patch("backend.search.request") as call:
            with self.assertRaisesRegex(ValueError, "missing or stale"):
                qdrant_search(db, "orchard", "paragraph", "bm25")
            call.assert_not_called()

    def test_demographics_rank_evidence_without_claiming_eligibility(self):
        evidence = ["ug-merit", "st-sc-scholarships", "subhadra"]
        profile = SchemeProfile(gender="woman", social_category="st", groups={"student"})
        results = check_schemes(profile, evidence)
        matches = {item["id"]: item for item in results}
        self.assertEqual(results[0]["id"], "st-sc-scholarships")
        self.assertTrue(any("Scheduled Tribe" in reason for reason in matches["st-sc-scholarships"]["match_reasons"]))
        self.assertTrue(any("gender as woman" in reason for reason in matches["subhadra"]["match_reasons"]))
        for scheme in ("st-sc-scholarships", "subhadra"):
            self.assertEqual(matches[scheme]["status"], "potential")
        self.assertIsNone(matches["ug-merit"]["findings"][0]["passed"])

    def test_discovery_uses_district_and_optional_demographics_in_retrieval(self):
        with patch("backend.main.search_policies", return_value=([], "keyword", False)) as retrieve, patch(
            "backend.main.answer_question", return_value={}
        ) as generate:
            discover(DiscoveryRequest(district="Balasore", profile=SchemeProfile(gender="woman", social_category="st")))
            search_input = retrieve.call_args.args[0]
            self.assertIn("Balasore", search_input)
            self.assertIn("woman", search_input)
            self.assertIn("Scheduled Tribe (ST)", search_input)
            self.assertNotIn("Scheduled Tribe", generate.call_args.args[0])
            discover(DiscoveryRequest(district="Balasore"))
            self.assertIn("Balasore", retrieve.call_args.args[0])

    def test_follow_up_context_reaches_search_and_generation(self):
        with patch("backend.main.search_policies", return_value=([], "keyword", False)) as retrieve, patch(
            "backend.main.answer_question", return_value={}
        ) as generate:
            discover(DiscoveryRequest(
                question="What documents do I need?",
                follow_up=FollowUpContext(questions=["Who can receive the benefit?"], schemes=["SUBHADRA"]),
            ))
            self.assertIn("SUBHADRA", retrieve.call_args.args[0])
            self.assertIn("What documents do I need?", generate.call_args.args[0])
            self.assertIn("Earlier search context", generate.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
