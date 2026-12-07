import json
import os
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

from backend.catalog_trigger import request_catalog_refresh
from backend.mcp_client import server_enabled
from backend.rag import answer_question
from backend.search import discovery_evidence, policy_query_expansion, search
from backend.storage import catalog, database, initialize
from backend.scheme_check import SchemeProfile, check_schemes, demographic_context, profile_search_context, ug_merit_findings
from backend.web_search import search_web

load_dotenv(Path(__file__).with_name(".env"), override=False)
app = FastAPI(title="Odisha Scholarship Finder")
web_search_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="tavily")


class EvidenceFilters(BaseModel):
    scheme_id: str | None = Field(default=None, max_length=100)
    jurisdiction: Literal["state", "central", "joint"] | None = None
    version: str | None = Field(default=None, max_length=120)


class Question(BaseModel):
    question: str = Field(min_length=3, max_length=600)
    filters: EvidenceFilters | None = None


class FollowUpContext(BaseModel):
    questions: list[Annotated[str, Field(max_length=600)]] = Field(default_factory=list, max_length=3)
    schemes: list[Annotated[str, Field(max_length=150)]] = Field(default_factory=list, max_length=3)


class DiscoveryRequest(BaseModel):
    question: str | None = Field(default=None, min_length=3, max_length=600)
    profile: SchemeProfile | None = None
    filters: EvidenceFilters | None = None
    district: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z][A-Za-z .'-]*$")
    follow_up: FollowUpContext | None = None

    @model_validator(mode="after")
    def validate_discovery(self):
        if self.question is not None:
            self.question = self.question.strip()
            if len(self.question) < 3:
                raise ValueError("Enter at least three characters for a question.")
        if self.question is None and self.profile is None and self.district is None:
            raise ValueError("Provide a question, district, or profile.")
        return self


class UgMeritProfile(BaseModel):
    odisha_resident: bool
    first_year: bool
    recognized_degree: bool
    qualifying_class_xii: bool
    annual_income: int = Field(ge=0)
    marks: float = Field(ge=0, le=100)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/schemes")
def schemes():
    with database() as db:
        initialize(db)
        return catalog(db)


@app.post("/schemes/refresh", status_code=202)
def refresh_schemes(background_tasks: BackgroundTasks):
    background_tasks.add_task(request_catalog_refresh)
    return {"status": "accepted"}


@app.post("/questions")
def questions(request: Question):
    question = request.question.strip()
    return question_response(question, request.filters)


def search_policies(question, filters, *, limit=5):
    with database() as db:
        initialize(db)
        db.commit()  # A fresh database may still have the catalog seed transaction open.
        db.execute("BEGIN")
        return search(db, question, filters.model_dump(exclude_none=True) if filters else None, limit=limit)


def question_response(question, filters=None):
    web_search = start_web_search(question)
    evidence, mode, _ = search_policies(question, filters)
    web_passages = finish_web_search(web_search)
    answer = answer_question(question, evidence, web_evidence=web_passages or ())
    answer["search_mode"] = mode
    if web_search:
        answer["web_search"] = "unavailable" if web_passages is None else "completed"
    return answer


def start_web_search(query):
    return web_search_pool.submit(search_web, query) if query and server_enabled("tavily") else None


def finish_web_search(future):
    if future is None:
        return None
    try:
        return future.result(timeout=10)
    except FutureTimeout:
        future.cancel()
        return None


@app.post("/discover")
def discover(request: DiscoveryRequest):
    return next(event["result"] for event in discovery_events(request) if event["type"] == "result")


@app.post("/discover/stream")
def stream_discovery(request: DiscoveryRequest):
    events = (json.dumps(jsonable_encoder(event), ensure_ascii=False) + "\n" for event in discovery_events(request))
    return StreamingResponse(events, media_type="application/x-ndjson", headers={
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
    })


def discovery_events(request: DiscoveryRequest):
    yield {"type": "progress", "stage": "prepare"}
    question = request.question or "Which schemes might be relevant to my circumstances, and what should I check before applying?"
    profile_context = profile_search_context(request.profile) if request.profile else ""
    if profile_context:
        question += f"\n\nMy profile: {profile_context}"
    district_context = f"Search location: {request.district}, Odisha." if request.district else ""
    if district_context:
        question += f"\n\n{district_context}"
    earlier = " ".join(request.follow_up.questions + request.follow_up.schemes) if request.follow_up else ""
    if earlier:
        question += f"\n\nEarlier search context, for resolving references in the latest question: {earlier}"
    has_model = bool(os.getenv("GROQ_API_KEY"))
    failures = []
    demographic_terms = demographic_context(request.profile) if request.profile else ""
    expansion = policy_query_expansion(request.question or "")
    retrieval_query = " ".join(part for part in (request.question, expansion, profile_context, district_context, demographic_terms, earlier) if part)
    web_search = None
    if request.question:
        web_context = " ".join(request.follow_up.schemes) if request.follow_up else ""
        web_search = start_web_search(" ".join(part for part in (web_context[:100], district_context, request.question) if part))
        if web_search:
            yield {"type": "progress", "stage": "web", "running": True}
    yield {"type": "progress", "stage": "retrieve"}
    evidence, search_mode, fallback = search_policies(retrieval_query, request.filters, limit=20)
    if request.question:
        evidence = discovery_evidence(
            request.question, evidence,
            request.follow_up.schemes if request.follow_up else (),
            request.follow_up.questions if request.follow_up else (),
        )
    elif not request.profile:
        evidence = []
    match_passages = evidence
    evidence = evidence[:5]
    if fallback:
        failure = {"stage": "semantic", "kind": "unavailable"}
        failures.append(failure)
        yield {"type": "progress", "stage": "semantic", "failure": failure}
    yield {"type": "progress", "stage": "retrieve", "mode": search_mode, "completed": True, "count": len(evidence)}
    web_passages = None
    if web_search:
        web_passages = finish_web_search(web_search)
        if web_passages is None:
            failure = {"stage": "web", "kind": "unavailable"}
            failures.append(failure)
            yield {"type": "progress", "stage": "web", "failure": failure}
        else:
            yield {"type": "progress", "stage": "web", "completed": True, "count": len(web_passages)}
    answer_web_passages = (web_passages or ()) if evidence else ()
    passage_count = len(evidence) + len(answer_web_passages)
    if passage_count:
        yield {"type": "progress", "stage": "generate" if has_model else "sources", "count": passage_count}
    errors = []
    answer = answer_question(question, evidence, web_evidence=answer_web_passages, on_failure=errors.append)
    if errors:
        failure = {"stage": "generate", **errors[0]}
        failures.append(failure)
        yield {"type": "progress", "stage": "generate", "failure": failure}
        yield {"type": "progress", "stage": "sources", "count": passage_count}
    if web_search:
        answer["web_search"] = "unavailable" if web_passages is None else "completed"
    answer["search_mode"] = search_mode
    yield {"type": "progress", "stage": "match"}
    yield {"type": "result", "result": {
        "answer": answer,
        "schemes": check_schemes(request.profile, passages=match_passages, require_evidence=bool(request.question)),
        "search": {
            "input_mode": "combined" if request.question and request.profile else "profile" if request.profile else "question",
            "passage_count": passage_count,
            "failures": failures,
        },
    }}


@app.post("/schemes/ug-merit/check")
def check_ug_merit(profile: UgMeritProfile):
    findings = ug_merit_findings(
        profile.odisha_resident, profile.annual_income <= 600_000, profile.marks >= 60,
        profile.qualifying_class_xii, profile.recognized_degree, profile.first_year,
    )
    return {
        "version": findings[0]["citation"]["version"],
        "matches": all(item["passed"] for item in findings),
        "findings": findings,
    }


@app.post("/schemes/check")
def scheme_check(profile: SchemeProfile):
    return check_schemes(profile)
