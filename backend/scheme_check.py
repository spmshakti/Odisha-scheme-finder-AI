from textwrap import shorten
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StrictFloat, StrictInt

from backend.storage import catalog, database, evidence_by_ids, initialize

Group = Literal[
    "student", "farmer", "landless", "older_adult", "widow", "disability",
    "women", "girls_technical", "maternity", "self_help_group", "students_with_disabilities",
    "students_without_parental_support", "education_loan", "st_sc_student",
    "health", "food", "rural_housing", "construction_worker", "construction_worker_housing",
    "agri_enterprise",
]
IncomeBand = Literal["under_1", "1_to_5", "over_5_to_6", "over_6"]
MarksBand = Literal["under_60", "60_to_75", "75_and_above"]


class SchemeProfile(BaseModel):
    odisha_resident: bool | None = None
    gender: Literal["woman", "man", "transgender", "non_binary", "other"] | None = None
    social_category: Literal["general", "obc", "ews", "sc", "st", "other"] | None = None
    groups: set[Group | Literal["other"]] = Field(default_factory=set)
    support_options: set[Group] = Field(default_factory=set)
    age: Annotated[StrictInt, Field(ge=0, le=130)] | None = None
    receives_pension: bool | None = None
    disability_certificate: bool | None = None
    first_year: bool | None = None
    recognized_degree: bool | None = None
    qualifying_class_xii: bool | None = None
    annual_income: IncomeBand | Annotated[StrictInt, Field(ge=0, le=9_007_199_254_740_991)] | None = None
    marks: MarksBand | Annotated[StrictFloat, Field(ge=0, le=100)] | None = None


GROUP_DESCRIPTIONS = {
    "student": "student",
    "farmer": "small or marginal farmer",
    "landless": "landless agricultural household",
    "older_adult": "older adult",
    "widow": "widow",
    "disability": "person with a disability",
    "women": "woman",
    "construction_worker": "construction worker or family member",
    "girls_technical": "technical training for girls",
    "maternity": "pregnancy or breastfeeding support",
    "self_help_group": "women's self-help group loans",
    "students_with_disabilities": "education for students with disabilities",
    "students_without_parental_support": "education without parental support",
    "education_loan": "education loan support",
    "st_sc_student": "scholarships for Scheduled Tribe or Scheduled Caste students",
    "health": "health coverage",
    "food": "food assistance",
    "rural_housing": "rural housing assistance",
    "construction_worker_housing": "rural housing for construction workers",
    "agri_enterprise": "starting an agricultural business",
}
INCOME_DESCRIPTIONS = {
    "under_1": "below INR 1 lakh",
    "1_to_5": "INR 1 lakh to INR 5 lakh",
    "over_5_to_6": "above INR 5 lakh and up to INR 6 lakh",
    "over_6": "above INR 6 lakh",
}
MARKS_DESCRIPTIONS = {
    "under_60": "below 60%",
    "60_to_75": "at least 60% and below 75%",
    "75_and_above": "75% to 100%",
}


def profile_search_context(profile: SchemeProfile) -> str:
    sentences = []
    if profile.odisha_resident is not None:
        residency = "a permanent resident of Odisha" if profile.odisha_resident else "not a permanent resident of Odisha"
        sentences.append(f"I am {residency}.")
    described_groups = profile.groups - {"other"}
    if described_groups:
        sentences.append("My circumstances include " + ", ".join(GROUP_DESCRIPTIONS[key] for key in sorted(described_groups)) + ".")
    if profile.support_options:
        sentences.append("I am looking for " + ", ".join(GROUP_DESCRIPTIONS[key] for key in sorted(profile.support_options)) + ".")
    if profile.age is not None:
        age_group = "under 18" if profile.age < 18 else "18 to 59" if profile.age < 60 else "60 or older"
        sentences.append(f"My age group is {age_group}.")

    if "student" in profile.groups:
        income = profile.annual_income
        if isinstance(income, int):
            if income < 100_000:
                income = "under_1"
            elif income <= 500_000:
                income = "1_to_5"
            elif income <= 600_000:
                income = "over_5_to_6"
            else:
                income = "over_6"
        if income is not None:
            sentences.append(f"My annual parental income is {INCOME_DESCRIPTIONS[income]}.")
        marks = profile.marks
        if isinstance(marks, (int, float)):
            marks = "under_60" if marks < 60 else "60_to_75" if marks < 75 else "75_and_above"
        if marks is not None:
            sentences.append(f"My qualifying exam marks are {MARKS_DESCRIPTIONS[marks]}.")
        student_answers = (
            (profile.first_year, "I am in the year I joined my degree.", "I am past the year I joined my degree."),
            (profile.recognized_degree, "I am pursuing a regular degree at a recognized institution.", "I am not pursuing a regular degree at a recognized institution."),
            (profile.qualifying_class_xii, "I completed Class XII or equivalent at a qualifying institution.", "I have not completed Class XII or equivalent at a qualifying institution."),
        )
        sentences.extend(yes if value else no for value, yes, no in student_answers if value is not None)

    if profile.receives_pension is not None:
        sentences.append("I receive a government pension." if profile.receives_pension else "I do not receive a government pension.")
    if "disability" in profile.groups and profile.disability_certificate is not None:
        sentences.append("I have a disability certificate." if profile.disability_certificate else "I do not have a disability certificate.")
    return " ".join(sentences)


def demographic_context(profile: SchemeProfile) -> str:
    gender = {"woman": "woman", "man": "man", "transgender": "transgender person", "non_binary": "non-binary person"}
    category = {"general": "General", "obc": "Other Backward Class (OBC)", "ews": "Economically Weaker Section (EWS)",
                "sc": "Scheduled Caste (SC)", "st": "Scheduled Tribe (ST)"}
    terms = [gender.get(profile.gender), category.get(profile.social_category)]
    return " ".join(term for term in terms if term)


def ug_merit_findings(resident, income_met, marks_met, qualifying_class_xii, recognized_degree, first_year):
    rules = [
        ("Permanent resident of Odisha", resident, "ug-merit-1"),
        ("Annual parental income of INR 600,000 or less", income_met, "ug-merit-1"),
        ("At least 60% in the qualifying exam", marks_met, "ug-merit-2"),
        ("Completed Class XII or equivalent at a qualifying institution", qualifying_class_xii, "ug-merit-2"),
        ("Pursuing a regular degree at a recognized institution", recognized_degree, "ug-merit-2"),
        ("Applying in the year of joining the degree", first_year, "ug-merit-3"),
    ]
    with database() as db:
        initialize(db)
        evidence = {item["id"]: item for item in evidence_by_ids(db, [rule[2] for rule in rules])}
    return [
        {"label": label, "passed": passed, "citation": evidence[source]}
        for label, passed, source in rules
    ]


PROFILE_GROUPS = {
    "ug-merit": ({"student"}, "For students entering a regular undergraduate degree."),
    "gopabandhu": ({"student"}, "For higher education students from specified vulnerable households."),
    "cm-kisan": ({"farmer", "landless"}, "The guidelines describe support for small or marginal farmers and landless agricultural households."),
    "madhu-babu-pension": ({"older_adult", "widow", "disability"}, "The guidelines include older adults, widows, and people with disabilities among the groups served."),
}
STATUS_ORDER = {"matches_rules": 0, "potential": 1, "review": 2, "unmet": 3}


def check_schemes(profile: SchemeProfile | None, text_matches=None, *, passages=(), require_evidence=False):
    first_passage = {}
    for passage in passages:
        first_passage.setdefault(passage["scheme_id"], passage)
    evidence_rank = {scheme: rank for rank, scheme in enumerate(dict.fromkeys(text_matches or first_passage))}
    profile = profile or SchemeProfile()
    profile_groups = profile.groups.copy()
    if profile.age is not None and profile.age >= 60:
        profile_groups.add("older_adult")
    selected_groups = profile.support_options or profile_groups
    all_groups = profile_groups | profile.support_options

    results = []
    with database() as db:
        initialize(db)
        schemes = catalog(db)
    for scheme in schemes:
        if not scheme.get("category"):
            continue
        groups, reason = PROFILE_GROUPS.get(scheme["id"], (set(), "Review the official guidelines for eligibility."))
        if scheme.get("profile_groups"):
            groups = set(scheme["profile_groups"])
            reason = scheme["description"]
        matched_question = scheme["id"] in evidence_rank
        matched_selections = groups & selected_groups
        match_reasons = []
        women_match = (
            profile.gender == "woman" and "women" in groups
            and (matched_question or not selected_groups or bool(matched_selections))
        )
        student_category_match = (
            profile.social_category in {"sc", "st"}
            and "st_sc_student" in groups
            and ("student" in profile_groups or "st_sc_student" in profile.support_options or matched_question)
        )
        demographic_match = women_match or student_category_match
        if women_match:
            match_reasons.append("Your profile lists your gender as woman, and the catalog lists women among the groups this scheme serves.")
        if student_category_match:
            category = "Scheduled Caste" if profile.social_category == "sc" else "Scheduled Tribe"
            match_reasons.append(f"Your profile lists {category}. This scheme covers students in that category.")
        if matched_selections:
            details = ", ".join(GROUP_DESCRIPTIONS[key] for key in sorted(matched_selections))
            if profile.support_options:
                match_reasons.append(f"You selected support for {details}.")
            elif matched_selections == {"older_adult"} and "older_adult" not in profile.groups:
                match_reasons.append("Your age falls in the older-adult range.")
            else:
                match_reasons.append(f"Matches your profile: {details}.")
        if matched_question:
            match_reasons.append("The policy search retrieved a passage for this scheme.")
        relevant = bool(match_reasons) and (matched_question or not require_evidence)
        status = "potential" if matched_question or (
            profile.odisha_resident is not False and (groups & all_groups or demographic_match)
        ) else "review"
        findings = []
        if scheme["id"] == "ug-merit" and "student" in profile_groups:
            income = profile.annual_income
            marks = profile.marks
            income_met = income <= 600_000 if isinstance(income, int) else income != "over_6" if income else None
            marks_met = marks >= 60 if isinstance(marks, (int, float)) else marks != "under_60" if marks else None
            findings = ug_merit_findings(
                profile.odisha_resident, income_met, marks_met,
                profile.qualifying_class_xii, profile.recognized_degree, profile.first_year,
            )
            if any(item["passed"] is False for item in findings):
                status = "unmet"
            elif all(item["passed"] is True for item in findings):
                status = "matches_rules"
            reason = "These criteria come from the listed policy year. Check the official portal for current rules."
        if scheme["id"] == "madhu-babu-pension" and groups & profile_groups:
            if profile.receives_pension:
                status = "review"
                reason += " Check how your existing government pension affects this application."
            if "disability" in profile_groups and profile.disability_certificate is False:
                reason += " Check what proof of disability the application requires."
        result = {
            **{key: value for key, value in scheme.items() if key != "passages"},
            "status": status,
            "relevant": relevant,
            "match_reasons": match_reasons,
            "reason": reason,
            "findings": findings,
        }
        if passage := first_passage.get(scheme["id"]):
            result["match_evidence"] = {
                "topic": passage["topic"],
                "excerpt": shorten(passage["text"], width=320, placeholder="…"),
                "version": passage["version"],
                "url": passage["url"],
                "page": passage.get("page"),
            }
        results.append(((
            not relevant, not bool(matched_selections and profile.support_options),
            not demographic_match, not bool(matched_selections),
            evidence_rank.get(scheme["id"], len(evidence_rank)), STATUS_ORDER[status],
        ), result))
    return [item for _, item in sorted(results, key=lambda pair: pair[0])]
