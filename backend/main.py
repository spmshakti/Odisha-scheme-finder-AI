import json
import os

from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

from backend.application_windows import (
    ApplicationType, ApplicationWindow, Scheme, check_application_window, requested_window_parameters, window_requested,
)
from backend.rag import EVIDENCE_BY_ID, POLICIES, answer_question, retrieve, retrieve_by_meaning
from backend.scheme_check import SchemeProfile, check_schemes, profile_search_context, ug_merit_findings

app = FastAPI(title="Odisha Scholarship Finder")


class Question(BaseModel):
    question: str = Field(min_length=3, max_length=600)


class DiscoveryRequest(BaseModel):
    question: str | None = Field(default=None, min_length=3, max_length=600)
    profile: SchemeProfile | None = None

    @model_validator(mode="after")
    def validate_discovery(self):
        if self.question is not None:
            self.question = self.question.strip()
            if len(self.question) < 3:
                raise ValueError("Enter at least three characters for a question.")
        if self.question is None and self.profile is None:
            raise ValueError("Provide a question or a profile.")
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
    return [{key: value for key, value in item.items() if key != "passages"} for item in POLICIES]


@app.post("/questions")
def questions(request: Question):
    question = request.question.strip()
    return question_response(question)


def question_response(question, evidence=None):
    answer = answer_question(question, evidence)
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
    has_model = bool(os.getenv("GROQ_API_KEY"))
    evidence = None
    search_mode = "semantic"
    failures = []
    if has_model:
        yield {"type": "progress", "stage": "semantic"}
        errors = []
        evidence = retrieve_by_meaning(question, on_failure=errors.append)
        if errors:
            failure = {"stage": "semantic", **errors[0]}
            failures.append(failure)
            yield {"type": "progress", "stage": "semantic", "failure": failure}
    if evidence is None:
        yield {"type": "progress", "stage": "keyword"}
        evidence = retrieve(" ".join(part for part in (request.question, profile_context) if part))
        search_mode = "keyword"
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
    if window_parameters:
        yield {"type": "progress", "stage": "notices"}
        answer["application_window"] = check_application_window(*window_parameters)
    answer["search_mode"] = search_mode
    yield {"type": "progress", "stage": "match"}
    policy_matches = {item["scheme_id"] for item in evidence}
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
        "version": EVIDENCE_BY_ID["ug-merit-1"]["version"],
        "matches": all(item["passed"] for item in findings),
        "findings": findings,
    }


@app.post("/schemes/check")
def scheme_check(profile: SchemeProfile):
    return check_schemes(profile)
