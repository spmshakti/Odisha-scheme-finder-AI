"""Extract and chunk approved policy sources."""
import hashlib
import json
import re
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlsplit

from pypdf import PdfReader

from backend.storage import STRATEGIES, catalog, database, initialize, write_chunk, write_scheme

HEADING = re.compile(r"^(?:#{1,6}\s+|\d+(?:\.\d+)*[.)]\s+)|^[A-Z][A-Z &/\-]{3,70}$")
BLOCK_END = re.compile(r"\n\s*\n|\n(?=\s*(?:[-•*]\s|\d+[.)]\s))")


class PolicyHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "nav", "footer", "header", "aside", "noscript"}:
            self.skip += 1
        if not self.skip:
            if re.fullmatch(r"h[1-6]", tag):
                self.parts.append("\n\n# ")
            elif tag in {"p", "li", "tr", "br", "div"}:
                self.parts.append("\n\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style", "nav", "footer", "header", "aside", "noscript"}:
            self.skip = max(0, self.skip - 1)
        if not self.skip and tag in {"td", "th"}:
            self.parts.append(" | ")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def extract(raw, suffix):
    if suffix == ".pdf":
        pages = []
        for number, page in enumerate(PdfReader(BytesIO(raw)).pages, 1):
            content = page.extract_text()
            if not content.strip() and (page.get_contents() or page.images):
                raise ValueError(f"Page {number} has no searchable text; OCR or manual review required")
            pages.append(content)
    elif suffix in {".html", ".htm"}:
        parser = PolicyHTML()
        parser.feed(raw.decode("utf-8-sig"))
        parser.close()
        pages = ["".join(parser.parts)]
    else:
        raise ValueError(f"Unsupported document extension: {suffix}")
    if not any(page.strip() for page in pages):
        raise ValueError("Document has no searchable text")
    return pages


def split_page(text, variant, previous_heading=None):
    if variant == "section":
        sections = [(0, previous_heading)]
        for line in re.finditer(r"[^\n]+", text):
            label = line.group().strip()
            if HEADING.search(label) and len(label) <= 100:
                sections.append((line.start(), label.lstrip("# ")))
    else:
        sections = [(0, None)]
    for index, (start, heading) in enumerate(sections):
        end = sections[index + 1][0] if index + 1 < len(sections) else len(text)
        words = list(re.finditer(r"\S+", text[start:end]))
        first = 0
        while first < len(words):
            last = min(first + 250, len(words))
            if variant != "fixed" and last < len(words):
                block_end = None
                sentence_end = None
                for candidate in range(last, first, -1):
                    if BLOCK_END.search(text[start + words[candidate - 1].end():start + words[candidate].start() + 3]):
                        block_end = candidate
                        break
                    if sentence_end is None and words[candidate - 1].group().endswith((".", "!", "?")):
                        sentence_end = candidate
                last = block_end or sentence_end or last
            yield start + words[first].start(), start + words[last - 1].end(), heading
            first = last - 40 if variant == "fixed" and last < len(words) else last


def import_policy(entry, root):
    url = entry["url"]
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or not parts.hostname.endswith((".gov.in", ".nic.in")):
        raise ValueError(f"Expected an official HTTPS source: {url}")
    path = root / entry["file"]
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError("Source path must stay inside the manifest directory")
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    with database() as db:
        initialize(db)
    pages = extract(raw, path.suffix.lower())
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        schemes = {scheme["id"]: scheme for scheme in catalog(db)}
        scheme = {**schemes.get(entry["scheme_id"], {}), **entry.get("scheme", {}), "id": entry["scheme_id"]}
        for key in ("title", "jurisdiction", "category", "description"):
            if not scheme.get(key):
                raise ValueError(f"Missing scheme {key}: {scheme['id']}")
        if scheme["jurisdiction"] not in {"state", "central", "joint"}:
            raise ValueError("Jurisdiction must be state, central, or joint")
        scheme.setdefault("url", url)
        scheme.setdefault("version", entry["version"])
        document = hashlib.sha256(json.dumps([
            scheme["id"], url, entry["version"], entry["kind"], entry.get("effective_from"), digest
        ]).encode()).hexdigest()
        if db.execute("SELECT 1 FROM documents WHERE id=?", (document,)).fetchone():
            return False
        write_scheme(db, scheme)
        db.execute("""
            INSERT INTO documents(id, scheme_id, url, version, kind, effective_from, content_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (document, scheme["id"], url, entry["version"], entry["kind"], entry.get("effective_from"), digest))
        headings = {variant: None for variant in STRATEGIES}
        for number, page in enumerate(pages, 1):
            db.execute("INSERT INTO pages VALUES (?, ?, ?)", (document, number, page))
            for variant in STRATEGIES:
                for start, end, heading in split_page(page, variant, headings[variant]):
                    headings[variant] = heading
                    write_chunk(db, variant, document, {
                        "id": f"{document}-{variant}-{number}-{start}-{end}", "document_id": document,
                        "scheme_id": scheme["id"], "title": scheme["title"], "aliases": scheme.get("aliases", []),
                        "jurisdiction": scheme["jurisdiction"], "url": url, "version": entry["version"],
                        "document_type": entry["kind"], "effective_from": entry.get("effective_from"),
                        "page": number if path.suffix.lower() == ".pdf" else None,
                        "source_unit": number, "start": start, "end": end,
                        "section": heading or "", "topic": heading or entry["kind"], "text": page[start:end],
                    })
        db.execute("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                   ("corpus_revision", uuid4().hex))
    return True
