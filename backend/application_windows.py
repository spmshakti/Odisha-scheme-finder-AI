import re
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from io import BytesIO
from typing import Literal
from urllib.error import URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from pydantic import BaseModel
from pypdf import PdfReader
from pypdf.errors import PdfReadError

ARCHIVE = "https://dhe.odisha.gov.in/en/flash-news/archive"
IST = timezone(timedelta(hours=5, minutes=30))
Scheme = Literal["ug-merit", "gopabandhu"]
ApplicationType = Literal["fresh", "renewal"]
SCHEME_NAMES = {
    "ug-merit": r"e[\s-]*medh?abruti|ug\s+merit",
    "gopabandhu": r"gopabandhu|gssy",
}
UG_MERIT = re.compile(r"\b(?:u\.?\s*g\.?\s*merit|undergraduate merit)\b", re.I)
CYCLE = re.compile(r"(?<!\d)(20\d{2})\s*[-–/]\s*(?:20)?(\d{2})(?!\d)")
DATE = r"\d{1,2}[./-]\d{1,2}[./-]20\d{2}"
WINDOW = re.compile(rf"\bfrom\s+({DATE})\s+(?:to|through|till|until)\s+({DATE})\b", re.I)


def official_url(url):
    parts = urlsplit(url)
    return parts.netloc == "dhe.odisha.gov.in" and parts.scheme == "https"


class OfficialRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not official_url(newurl):
            raise ValueError("Unexpected source redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = build_opener(OfficialRedirects())


class ApplicationWindow(BaseModel):
    status: Literal["open", "upcoming", "closed", "unverified"]
    scheme_id: Scheme
    academic_year: str
    application_type: ApplicationType
    checked_at: datetime
    opens_on: date | None = None
    closes_on: date | None = None
    source_url: str
    source_title: str | None = None
    reason: str


class NoticeRows(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
            self.links = []
        elif self.row is not None and tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.links.append(href)

    def handle_data(self, data):
        if self.row is not None:
            self.row.append(data)

    def handle_endtag(self, tag):
        if tag == "tr" and self.row is not None:
            title = " ".join(" ".join(self.row).split())
            links = [urljoin(ARCHIVE, href) for href in self.links]
            official = next(
                (link for link in links if official_url(link)), ARCHIVE,
            )
            self.rows.append((title, official))
            self.row = None


def fetch_official(url):
    if not official_url(url):
        raise ValueError("Unexpected source URL")
    request = Request(url, headers={"User-Agent": "OdishaSchemeFinder/1.0"})
    with OPENER.open(request, timeout=4) as response:
        content = response.read(4_000_001)
        if len(content) > 4_000_000:
            raise ValueError("Official response exceeds size limit")
    return content


def fetch_archive():
    parser = NoticeRows()
    for url in (ARCHIVE, f"{ARCHIVE}?page=1"):
        parser.feed(fetch_official(url).decode("utf-8", errors="replace"))
    parser.close()
    return parser.rows


def explicit_windows(lines, application_type):
    for line in lines:
        if (
            re.search(r"\bvalidat\w*|\binstitut\w*\s+deadline\b", line, re.I)
            or not re.search(rf"\b{application_type}\b", line, re.I)
            or not re.search(r"\b(student|submit\w*|submission|apply\w*)\b", line, re.I)
            or len(re.findall(DATE, line)) != 2
        ):
            continue
        window = WINDOW.search(line)
        if window:
            try:
                opens_on, closes_on = map(parse_date, window.groups())
            except ValueError:
                continue
            if opens_on <= closes_on:
                yield opens_on, closes_on


def parse_date(value):
    day, month, year = map(int, re.split(r"[./-]", value))
    return date(year, month, day)


def requested_window_parameters(question):
    if not re.search(
        r"\bdeadline\b|\bcan i (?:still )?apply\b|\b(?:still open|are open|is open|closed|application window)\b",
        question, re.I,
    ):
        return None
    if CYCLE.search(question) or re.search(r"\blast year\b|\bprevious cycle\b", question, re.I):
        return None
    scheme_question = re.sub(r"\bgopabandhu\s+jan(?:a)?\s+arogya(?:\s+yojana)?\b", "", question, flags=re.I)
    schemes = [scheme for scheme, pattern in SCHEME_NAMES.items() if re.search(pattern, scheme_question, re.I)]
    if len(schemes) == 1:
        application_type = "renewal" if re.search(r"\brenew\w*\b", question, re.I) else "fresh"
        return schemes[0], application_type
    return None


def window_requested(question):
    parameters = requested_window_parameters(question)
    return check_application_window(*parameters) if parameters else None


def check_application_window(
    scheme_id: Scheme, application_type: ApplicationType = "fresh"
) -> ApplicationWindow:
    checked_at = datetime.now(IST)
    # The default lookup targets the academic year beginning in July.
    start = checked_at.year - (checked_at.month < 7)
    cycle = (str(start), f"{(start + 1) % 100:02}")
    unverified = ApplicationWindow(
        status="unverified", scheme_id=scheme_id, academic_year="-".join(cycle),
        application_type=application_type, checked_at=checked_at, source_url=ARCHIVE,
        reason="No explicit student application window was found for this scheme, year, and application type.",
    )
    try:
        rows = fetch_archive()
    except (OSError, URLError, ValueError):
        return unverified.model_copy(update={"reason": "The official notice archive could not be checked."})

    candidates = [
        (title, url) for title, url in rows
        if re.search(SCHEME_NAMES[scheme_id], title, re.I)
        and (scheme_id != "ug-merit" or UG_MERIT.search(title))
        and cycle in CYCLE.findall(title)
        and re.search(r"\bapplication\b|\bapplications\b", title, re.I)
    ]
    if not candidates:
        return unverified

    title, url = candidates[0]
    unverified = unverified.model_copy(update={"source_title": title, "source_url": url})
    if len(set(candidates)) != 1:
        return unverified.model_copy(update={"reason": "Multiple notices were found. The active student window could not be verified."})

    windows = set(explicit_windows([title], application_type))
    if urlsplit(url).path.lower().endswith(".pdf"):
        try:
            reader = PdfReader(BytesIO(fetch_official(url)))
            for page in reader.pages[:10]:
                windows.update(explicit_windows(page.extract_text().splitlines(), application_type))
        except (OSError, ValueError, PdfReadError):
            return unverified.model_copy(update={"reason": "The official notice was found but its PDF could not be read."})
    if len(windows) != 1:
        return unverified
    opens_on, closes_on = windows.pop()
    today = checked_at.date()
    status = "upcoming" if today < opens_on else "closed" if today > closes_on else "open"
    return unverified.model_copy(update={
        "status": status, "opens_on": opens_on, "closes_on": closes_on,
        "reason": "Status calculated from explicit student application dates in the official notice.",
    })
