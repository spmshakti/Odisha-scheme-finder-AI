import json
import os
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

from backend.application_windows import (
    ApplicationType, ApplicationWindow, Scheme, check_application_window, requested_window_parameters, window_requested,
)
from backend.rag import answer_question
from backend.search import search
from backend.storage import catalog, database, initialize
from backend.scheme_check import SchemeProfile, check_schemes, demographic_context, profile_search_context, ug_merit_findings

load_dotenv(Path(__file__).with_name(".env"), override=False)
app = FastAPI(title="Odisha Scholarship Finder")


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


@app.post("/questions")
def questions(request: Question):
    question = request.question.strip()
    return question_response(question, request.filters)


def search_policies(question, filters):
    with database() as db:
        initialize(db)
        db.execute("BEGIN")
        return search(db, question, filters.model_dump(exclude_none=True) if filters else None)


def question_response(question, filters=None):
    evidence, mode, _ = search_policies(question, filters)
    answer = answer_question(question, evidence)
    answer["search_mode"] = mode
    window = window_requested(question)
    if window:
        answer["application_window"] = window
    return answer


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
    retrieval_query = " ".join(part for part in (request.question, profile_context, district_context, demographic_terms, earlier) if part)
    evidence, search_mode, fallback = search_policies(retrieval_query, request.filters)
    if fallback:
        failure = {"stage": "semantic", "kind": "unavailable"}
        failures.append(failure)
        yield {"type": "progress", "stage": "semantic", "failure": failure}
        yield {"type": "progress", "stage": "keyword"}
    else:
        yield {"type": "progress", "stage": "keyword" if search_mode == "keyword" else "semantic"}
    if evidence:
        yield {"type": "progress", "stage": "generate" if has_model else "sources", "count": len(evidence)}
    errors = []
    answer = answer_question(question, evidence, on_failure=errors.append)
    if errors:
        failure = {"stage": "generate", **errors[0]}
        failures.append(failure)
        yield {"type": "progress", "stage": "generate", "failure": failure}
        yield {"type": "progress", "stage": "sources", "count": len(evidence)}
    window_parameters = requested_window_parameters(request.question) if request.question else None
    if not window_parameters and request.question and request.follow_up:
        window_parameters = requested_window_parameters(" ".join([request.question, *request.follow_up.schemes]))
    if window_parameters:
        yield {"type": "progress", "stage": "notices"}
        answer["application_window"] = check_application_window(*window_parameters)
    answer["search_mode"] = search_mode
    yield {"type": "progress", "stage": "match"}
    policy_matches = [item["scheme_id"] for item in evidence]
    yield {"type": "result", "result": {
        "answer": answer,
        "schemes": check_schemes(request.profile, policy_matches),
        "search": {
            "input_mode": "combined" if request.question and request.profile else "profile" if request.profile else "question",
            "passage_count": len(evidence),
            "failures": failures,
        },
    }}


@app.get("/schemes/{scheme_id}/application-window")
def application_window(scheme_id: Scheme, application_type: ApplicationType = "fresh") -> ApplicationWindow:
    return check_application_window(scheme_id, application_type)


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
