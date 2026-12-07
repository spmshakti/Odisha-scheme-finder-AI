"""Coalesce visit-triggered catalog refresh requests on the backend."""
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic

import httpx

logger = logging.getLogger(__name__)
WORKFLOW = "catalog-refresh.yml"
CHECK_INTERVAL = 15 * 60
FRESHNESS = timedelta(hours=6)
RETRY_AFTER = timedelta(minutes=45)
_lock = Lock()
_check_after = 0.0


def request_catalog_refresh():
    global _check_after
    token = os.getenv("ODISHA_CATALOG_REFRESH_TOKEN")
    repository = os.getenv("ODISHA_CATALOG_REPOSITORY", "spmshakti/Odisha-scheme-finder-AI")
    if not token or not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", repository):
        return
    with _lock:
        now = monotonic()
        if now < _check_after:
            return
        _check_after = now + CHECK_INTERVAL
    url = f"https://api.github.com/repos/{repository}/actions/workflows/{WORKFLOW}"
    headers = {"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}"}
    try:
        with httpx.Client(headers=headers, timeout=5) as client:
            response = client.get(f"{url}/runs", params={"branch": "main", "per_page": 5})
            response.raise_for_status()
            now_utc = datetime.now(timezone.utc)
            for run in response.json()["workflow_runs"]:
                if run["status"] != "completed":
                    return
                age = now_utc - datetime.fromisoformat(run["updated_at"])
                cooldown = FRESHNESS if run["conclusion"] == "success" else RETRY_AFTER
                if age < cooldown:
                    return
            client.post(f"{url}/dispatches", json={"ref": "main"}).raise_for_status()
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as error:
        logger.warning("Catalog refresh request failed (%s)", type(error).__name__)
