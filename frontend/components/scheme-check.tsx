import { type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ExternalLink } from "lucide-react";
import { Button, Card } from "./ui";

const labels = {
  matches_rules: ["Meets the checked criteria", "open"],
  potential: ["Worth checking", "upcoming"],
  review: ["Review guidelines", "unverified"],
  unmet: ["Some checked criteria are unmet", "closed"],
};

export type SchemeMatch = {
  id: string;
  title: string;
  category: string;
  description: string;
  version: string;
  url: string;
  application_url?: string;
  status: keyof typeof labels;
  relevant: boolean;
  match_reasons: string[];
  match_evidence?: { topic: string; excerpt: string; version: string; url: string; page?: number | null };
  reason: string;
  findings: { label: string; passed: boolean | null; citation: { url: string } }[];
};

export function DiscoveryForm({ busy, chatOpen, questionInput, submittedQuestion, answer, progress, matches, onSubmit, onEdit, onEditSearch, onBrowseCatalog }: {
  busy: boolean;
  chatOpen: boolean;
  questionInput: ReactNode;
  submittedQuestion: ReactNode;
  answer: ReactNode;
  progress: ReactNode;
  matches?: SchemeMatch[];
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEdit: () => void;
  onEditSearch: () => void;
  onBrowseCatalog: () => void;
}) {
  const relevantMatches = matches?.filter((match) => match.relevant).slice(0, 5) ?? [];
  return <>
    <form id="discovery-query" className="discovery-form" aria-labelledby="discover-heading" onSubmit={onSubmit} onChange={onEdit} noValidate>
      {questionInput}
    </form>
    {!chatOpen && <div className="discovery-idle-activity">{progress}</div>}
    {chatOpen && <section id="search-chat" className="discovery-chat" aria-labelledby="chat-heading">
      <header className="discovery-chat-header">
        <h2 id="chat-heading" className="tool-title" tabIndex={-1}>Your search</h2>
        <div className="search-result-nav">
          {relevantMatches.length > 0 && <a className="button button--ghost" href="#search-results-heading">
            View matching schemes <ArrowDown size={17} aria-hidden="true" />
          </a>}
          <Button type="button" variant="ghost" onClick={onEditSearch} disabled={busy}>
            <ArrowLeft size={17} aria-hidden="true" /> Edit search
          </Button>
        </div>
      </header>
      <div className="chat-flow">
        {submittedQuestion}
        {answer}
      </div>
      <div className="discovery-side">
      {progress}
      {matches && <section className="result discovery-results">
        <div className="results-heading">
          <h2 id="search-results-heading" tabIndex={-1}>{relevantMatches.length ? "Relevant schemes" : "No policy match"}</h2>
          {relevantMatches.length > 0 && <span className="result-count">{relevantMatches.length} {relevantMatches.length === 1 ? "match" : "matches"}</span>}
        </div>
        {relevantMatches.length === 0 && <div className="empty-results">
          <Button type="button" variant="primary" onClick={onBrowseCatalog}>Browse the policy catalog</Button>
          <Button type="button" onClick={onEditSearch} disabled={busy}>Edit search</Button>
        </div>}
        {relevantMatches.length > 0 && <p className="hint">Check the official rules before applying.</p>}
        <div className="catalog-grid">{relevantMatches.map((match) => {
          const [label, tone] = labels[match.status];
          return <Card as="article" className="scheme-card" key={match.id}>
            <h3>{match.title}</h3>
            <div className="match-meta"><span>{match.category}</span><strong className={`status-label status-label--${tone}`}>{label}</strong></div>
            <p>{match.description}</p>
            {(match.match_evidence || match.match_reasons.length > 0 || match.reason !== match.description) && <details className="match-explanation">
              <summary>Why this matches</summary>
              {match.match_reasons.length > 0 && (
              <ul>{match.match_reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              )}
              {match.match_evidence && <div className="match-evidence">
                <p><strong>{match.match_evidence.topic}</strong></p>
                <blockquote>{match.match_evidence.excerpt}</blockquote>
                <a href={match.match_evidence.page
                  ? `${match.match_evidence.url.split("#")[0]}#page=${match.match_evidence.page}`
                  : match.match_evidence.url}>
                  Policy source · {match.match_evidence.version}{match.match_evidence.page ? ` · Page ${match.match_evidence.page}` : ""}
                </a>
              </div>}
              {match.reason !== match.description && <p>{match.reason}</p>}
            </details>}
            <p className="hint">Policy version · {match.version}</p>
            {match.findings.length > 0 && <details>
              <summary>See checked criteria</summary>
              <ul className="findings">{match.findings.map((finding) => <li key={finding.label}>
                <strong>{finding.passed === null ? "Unanswered" : finding.passed ? "Met" : "Unmet"}</strong>
                <span>{finding.label} (<a href={finding.citation.url}>source</a>)</span>
              </li>)}</ul>
            </details>}
            <div className="source-actions match-actions">
              <a className="official-link" href={match.url}>
                Official guidelines <ExternalLink size={15} aria-hidden="true" />
              </a>
              {match.application_url && <a href={match.application_url}>Application portal</a>}
            </div>
          </Card>;
        })}</div>
      </section>}
      </div>
    </section>}
  </>;
}
