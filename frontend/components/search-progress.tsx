import { Check, CircleAlert, LoaderCircle } from "lucide-react";

export type SearchFailure = {
  stage: "semantic" | "generate" | "web";
  kind: "http" | "network" | "invalid_response" | "unavailable";
  status?: number;
};

export type SearchStep = {
  type: "progress";
  stage: "prepare" | "semantic" | "keyword" | "generate" | "sources" | "web" | "match";
  count?: number;
  failure?: SearchFailure;
};

export function failureLabel(failure: SearchFailure) {
  if (failure.stage === "web") return "Live web search was unavailable. Using the scheme catalog.";
  if (failure.kind === "unavailable") return "The search index is unavailable. Using keyword search.";
  const action = failure.stage === "semantic" ? "AI policy search" : "AI answer generation";
  const reason = failure.kind === "http" ? ` (Groq HTTP ${failure.status})`
    : failure.kind === "network" ? " (Groq connection failed)"
    : " (invalid Groq response)";
  const fallback = failure.stage === "semantic" ? "Using keyword search." : "Showing matching policy passages.";
  return `${action} failed${reason}. ${fallback}`;
}

function stepLabel(step: SearchStep) {
  switch (step.stage) {
    case "prepare": return "Prepare search";
    case "semantic": return "Search the policy index";
    case "keyword": return "Match policy keywords";
    case "generate": return "Draft cited AI answer";
    case "sources": return "Prepare source passages";
    case "web": return "Search the live web";
    case "match": return "Check scheme matches";
  }
}

export function SearchProgress({ steps }: { steps: SearchStep[] }) {
  const active = steps.at(-1);
  return <section className="search-progress" aria-label="Search progress">
    <p className="search-progress-heading">Search progress</p>
    <p className="visually-hidden" role="status">{active?.failure ? failureLabel(active.failure) : active ? `In progress: ${stepLabel(active)}` : "Sending your search"}</p>
    <ol className="search-progress-steps">
      {!active && <li aria-current="step"><LoaderCircle className="search-spinner" size={16} aria-hidden="true" />Sending your search</li>}
      {steps.map((step, index) => {
        const current = index === steps.length - 1 && !step.failure;
        const Icon = step.failure ? CircleAlert : current ? LoaderCircle : Check;
        return <li key={step.stage} className={step.failure ? "search-step-failed" : undefined} aria-current={current ? "step" : undefined}>
          <Icon className={current ? "search-spinner" : undefined} size={16} aria-hidden="true" />
          <span>{step.failure ? failureLabel(step.failure) : stepLabel(step)}{step.count !== undefined && ` · ${step.count} ${step.count === 1 ? "passage" : "passages"}`}</span>
        </li>;
      })}
    </ol>
  </section>;
}
