import { useId, useState } from "react";
import { BookOpen, Check, CircleAlert, FileCheck, Globe2, ListOrdered, Minimize2, Search, Send, Sparkles } from "lucide-react";

export type SearchFailure = {
  stage: "semantic" | "generate" | "web";
  kind: "http" | "network" | "invalid_response" | "unavailable";
  status?: number;
};

export type SearchStep = {
  type: "progress";
  stage: "prepare" | "retrieve" | "semantic" | "keyword" | "generate" | "sources" | "web" | "match";
  mode?: "hybrid" | "dense" | "bm25" | "keyword";
  completed?: boolean;
  running?: boolean;
  count?: number;
  failure?: SearchFailure;
};

export function updateSearchSteps(steps: SearchStep[], event: SearchStep): SearchStep[] {
  const updated = steps.map((step) => {
    if (step.stage === event.stage) return event;
    if (step.running || step.completed || step.failure) return step;
    return { ...step, completed: true };
  });
  return steps.some((step) => step.stage === event.stage) ? updated : [...updated, event];
}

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
    case "prepare": return "Preparing search";
    case "retrieve":
      switch (step.mode) {
        case "hybrid": return "Hybrid retrieval and ranking";
        case "dense": return "Semantic retrieval and ranking";
        case "bm25": return "Lexical retrieval and ranking (Qdrant BM25)";
        case "keyword": return "Lexical retrieval and ranking (SQLite)";
        default: return "Retrieving and ranking policy passages";
      }
    case "semantic": return "Search the policy index";
    case "keyword": return "Match policy keywords";
    case "generate": return "Drafting a cited answer";
    case "sources": return "Preparing source passages";
    case "web": return step.completed ? "Live web search" : "Searching the live web";
    case "match": return "Checking scheme matches";
  }
}

const stageIcons = { prepare: Send, retrieve: BookOpen, semantic: BookOpen, keyword: Search, web: Globe2, generate: Sparkles, sources: FileCheck, match: ListOrdered };

type ActivityPhase = "idle" | "searching" | "revealing" | "complete" | "no-match" | "failed";

export function SearchProgress({ steps, phase }: { steps: SearchStep[]; phase: ActivityPhase }) {
  const revealing = phase === "revealing";
  const runningSearch = phase === "searching" || revealing;
  const [panel, setPanel] = useState({ runningSearch, expanded: runningSearch });
  if (panel.runningSearch !== runningSearch) setPanel({ runningSearch, expanded: runningSearch });
  const expanded = panel.runningSearch === runningSearch ? panel.expanded : runningSearch;
  const detailsId = useId();
  const active = steps.findLast((step) => !step.completed && !step.failure);
  const latest = steps.at(-1);
  const stage = active ?? latest;
  const searchingTitle = active ? stepLabel(active) : latest?.failure ? failureLabel(latest.failure) : latest ? `${stepLabel(latest)} complete` : "Sending your question";
  const { icon: StageIcon, title } = {
    idle: { icon: Search, title: "Ready to search" },
    searching: { icon: stage ? stageIcons[stage.stage] : Send, title: searchingTitle },
    revealing: { icon: FileCheck, title: "Showing your answer" },
    complete: { icon: Check, title: "Results ready" },
    "no-match": { icon: Search, title: "No policy match" },
    failed: { icon: CircleAlert, title: "Search interrupted" },
  }[phase];
  return <section className="search-activity" data-expanded={expanded} aria-label="Search progress">
    <button className="search-activity-visual" type="button" aria-expanded={expanded} aria-controls={detailsId}
      aria-label={expanded ? "Collapse search activity" : "Expand search activity"}
      title={expanded ? "Collapse search activity" : `${title} · Expand search activity`}
      onClick={() => setPanel({ runningSearch, expanded: !expanded })}>
      <StageIcon className="search-activity-icon" key={phase === "searching" ? stage?.stage ?? phase : phase} size={expanded ? 68 : 21} strokeWidth={1.35} aria-hidden="true" />
      {expanded && <Minimize2 className="search-activity-collapse" size={18} aria-hidden="true" />}
    </button>
    <p className={expanded ? "search-progress-heading search-activity-title" : "visually-hidden"} role="status">{title}</p>
    <div className="search-activity-body" id={detailsId} hidden={!expanded}>
    {(steps.length > 0 || revealing) && <ol className="search-progress-steps">
      {steps.map((step) => {
        const running = phase === "searching" && !step.failure && !step.completed;
        const interrupted = phase === "failed" && !step.completed;
        const Icon = step.failure || interrupted ? CircleAlert : running ? stageIcons[step.stage] : Check;
        return <li key={step.stage} className={step.failure ? "search-step-failed" : undefined}
          data-running={running ? "" : undefined} aria-current={running && step === active ? "step" : undefined}>
          <Icon className={running ? "search-spinner" : undefined} size={16} aria-hidden="true" />
          <span className="visually-hidden">{running ? "In progress. " : interrupted ? "Interrupted. " : step.failure ? "" : "Completed. "}</span>
          <span>{step.failure ? failureLabel(step.failure) : stepLabel(step)}{step.count !== undefined && ` · ${step.count} ${step.count === 1 ? "passage" : "passages"}`}</span>
        </li>;
      })}
      {revealing && <li aria-current="step"><FileCheck size={16} aria-hidden="true" />Revealing the answer word by word</li>}
    </ol>}
    </div>
  </section>;
}
