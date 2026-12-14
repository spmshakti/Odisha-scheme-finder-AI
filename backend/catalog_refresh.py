"""Discover scheme listings from approved Odisha department directories."""
import time
import socket
from urllib.error import URLError, HTTPError
import hashlib
import json
import logging
import re
from html.parser import HTMLParser
from urllib.parse import urldefrag, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from backend.storage import CATALOG_UPDATES, SEED

logger = logging.getLogger(__name__)
DIRECTORIES = (
    ("https://sdte.odisha.gov.in/en/sdte-schemes/major-schemes", "Skill development",
     "Odisha Skill Development & Technical Education Department"),
    ("https://ssepd.odisha.gov.in/en/schemes-programme/ssedp-schemes", "Social welfare",
     "Odisha Social Security & Empowerment of Persons with Disabilities Department"),
)
MAX_HTML_BYTES = 2_000_000
MAX_LISTINGS_PER_DIRECTORY = 50


def official_url(url):
    parsed = urlsplit(url)
    return (parsed.scheme == "https" and parsed.port in (None, 443)
            and not parsed.username and not parsed.password
            and bool(parsed.hostname and parsed.hostname.endswith(".odisha.gov.in")))


class OfficialDirectoryRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not official_url(newurl):
            raise ValueError("Directory redirected outside Odisha government sites")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class SchemeTable(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []
        self.rows = None
        self.cells = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.rows = []
        elif tag == "tr" and self.rows is not None:
            self.cells = []
        elif tag in {"th", "td"} and self.cells is not None:
            self.cell = ([], [])
        elif tag == "a" and self.cell is not None:
            href = dict(attrs).get("href")
            if href and not href.startswith("#"):
                self.cell[1].append(href)

    def handle_data(self, data):
        if self.cell is not None:
            self.cell[0].append(data)

    def handle_endtag(self, tag):
        if tag in {"th", "td"} and self.cell is not None:
            parts, links = self.cell
            self.cells.append((" ".join("".join(parts).split()), links))
            self.cell = None
        elif tag == "tr" and self.cells is not None:
            self.rows.append(self.cells)
            self.cells = None
            self.cell = None
        elif tag == "table" and self.rows is not None:
            self.tables.append(self.rows)
            self.rows = self.cells = self.cell = None


def listings(html, directory):
    table = SchemeTable()
    table.feed(html)
    table.close()
    for rows in table.tables:
        for index, row in enumerate(rows):
            headers = [cell[0].casefold() for cell in row]
            if "title" not in headers or not any("detail" in name or "download" in name for name in headers):
                continue
            title_index = headers.index("title")
            details_index = next(i for i, name in enumerate(headers) if "detail" in name or "download" in name)
            for cells in rows[index + 1:]:
                if len(cells) <= max(title_index, details_index):
                    continue
                title = cells[title_index][0]
                if not 3 <= len(title) <= 250:
                    continue
                urls = (urldefrag(urljoin(directory, link))[0] for link in cells[details_index][1])
                official = next((url for url in urls if url != directory and official_url(url)), None)
                if official:
                    yield title, official


def download_directory(url):
    opener = build_opener(OfficialDirectoryRedirects())
    request = Request(url, headers={"User-Agent": "OdishaSchemeFinder/1.0"})
    with opener.open(request, timeout=30) as response:
        raw = response.read(MAX_HTML_BYTES + 1)
        encoding = response.headers.get_content_charset() or "utf-8"
    if len(raw) > MAX_HTML_BYTES:
        raise ValueError("Scheme directory exceeds the download limit")
    return raw.decode(encoding)

def download_with_retry(directory, attempts=3):
    for attempt in range(1, attempts + 1):
        try:
            print(
                f"Fetching {directory} "
                f"(Attempt {attempt}/{attempts})",
                flush=True
            )

            result = download_directory(directory)

            print(
                f"Successfully fetched {directory}",
                flush=True
            )

            return result

        except HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504):
                raise

            logging.warning(
                "HTTP error %s for %s",
                error.code,
                directory
            )

            if attempt == attempts:
                raise

        except (URLError, TimeoutError, ConnectionError) as error:
            logging.warning(
                "Connection failed for %s: %s",
                directory,
                error
            )

            if attempt == attempts:
                raise

        delay = 5 * (2 ** (attempt - 1))

        print(
            f"Retrying in {delay} seconds...",
            flush=True
        )

        time.sleep(delay)


def title_key(title):
    title = re.sub(r"\s+\([A-Z0-9]{2,12}\)$", "", title)
    return " ".join(word for word in re.findall(r"[^\W_]+", title.casefold())
                    if word not in {"scheme", "yojana", "yojna"})


def refresh_snapshot(snapshot=CATALOG_UPDATES, fetch=download_with_retry):
    existing = json.loads(snapshot.read_text(encoding="utf-8")) if snapshot.exists() else []
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    known_titles = {title_key(row["title"]) for row in seed}
    known_urls = {urldefrag(row["url"])[0] for row in seed}
    collected = {row["id"]: row for row in existing}
    previous_urls = {row["url"]: row["id"] for row in existing}
    previous_titles = {(row["directory"], title_key(row["title"])): row["id"] for row in existing}
    seen_titles = set()
    seen_urls = set()
    successful = 0
    for directory, category, department in DIRECTORIES:
        try:
            candidates = list(listings(fetch(directory), directory))
            if not candidates or len(candidates) > MAX_LISTINGS_PER_DIRECTORY:
                raise ValueError("Unexpected scheme directory size")
        except (OSError, UnicodeError, ValueError):
            logger.exception("Could not refresh %s", directory)
            continue
        successful += 1
        for title, url in candidates:
            title = re.sub(r"^SOP of\s+", "", title, flags=re.IGNORECASE)
            if title.casefold().endswith(" rules"):
                continue
            key = title_key(title)
            if not key or key in known_titles or key in seen_titles or url in known_urls or url in seen_urls:
                continue
            seen_titles.add(key)
            seen_urls.add(url)
            identity = hashlib.sha256(f"{directory}\n{key}".encode()).hexdigest()[:24]
            scheme_id = previous_urls.get(url) or previous_titles.get((directory, key)) or f"directory-{identity}"
            description = f"{department} lists {title}. Open the official source for the current scheme details."
            collected[scheme_id] = {
                "id": scheme_id, "title": title, "url": url, "directory": directory,
                "category": category, "department": department,
                "jurisdiction": "central" if key in {
                    "national social assistance programme", "national family benefit",
                } else "state",
                "version": "Official department listing", "description": description,
            }
    if not successful:
        raise RuntimeError("No official scheme directories could be refreshed")
    updated = sorted(collected.values(), key=lambda row: row["id"])
    if updated != existing:
        temporary = snapshot.with_suffix(".tmp")
        temporary.write_text(json.dumps(updated, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(snapshot)
    return len(updated) - len(existing), updated != existing


if __name__ == "__main__":
    added, changed = refresh_snapshot()
    print(f"Official scheme directory entries added: {added}. Snapshot changed: {changed}.")
