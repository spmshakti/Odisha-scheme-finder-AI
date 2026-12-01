import { type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ExternalLink, Search } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Button, Card } from "./ui";

const AnimatedCard = motion.create(Card);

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
  reason: string;
  findings: { label: string; passed: boolean | null; citation: { url: string } }[];
};

export function DiscoveryForm({ busy, chatOpen, questionInput, submittedQuestion, answer, matches, onSubmit, onEdit, onEditSearch, onStatus, hasStatus }: {
  busy: boolean;
  chatOpen: boolean;
  questionInput: ReactNode;
  submittedQuestion: ReactNode;
  answer: ReactNode;
  matches?: SchemeMatch[];
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEdit: () => void;
  onEditSearch: () => void;
  onStatus: (id: string) => void;
  hasStatus: (id: string) => boolean;
}) {
  const relevantMatches = matches?.filter((match) => match.relevant).slice(0, 5) ?? [];
  const reducedMotion = useReducedMotion();
  return <>
    <div>
      <div className="tool-heading discovery-heading">
        <span className="tool-icon"><Search size={22} aria-hidden="true" /></span>
        <div>
          <h2 id="discover-heading" className="tool-title" tabIndex={-1}>Search for schemes</h2>
          <p className="section-intro">Choose a district, ask a question, or do both.</p>
        </div>
      </div>
      <form id="discovery-query" className="discovery-form" onSubmit={onSubmit} onChange={onEdit} noValidate>
        {questionInput}
      </form>
    </div>
    {chatOpen && <section id="search-chat" className="discovery-chat" aria-labelledby="chat-heading">
      <header className="discovery-chat-header">
        <h2 id="chat-heading" className="tool-title" tabIndex={-1}>Scheme assistant</h2>
        <Button type="button" variant="ghost" onClick={onEditSearch} disabled={busy}>
          <ArrowLeft size={17} aria-hidden="true" /> Edit search
        </Button>
      </header>
      <div className="chat-flow">
        {submittedQuestion}
        {answer}
      </div>
      {matches && <section className="result discovery-results">
        <div className="results-heading">
          <h2 id="search-results-heading" tabIndex={-1}>Relevant schemes</h2>
          <span className="result-count">{relevantMatches.length} {relevantMatches.length === 1 ? "match" : "matches"}</span>
        </div>
        {relevantMatches.length === 0 && <p className="empty-results">No relevant schemes were found. Try changing your question or support options.</p>}
        {relevantMatches.length > 0 && <p className="hint">Check the official rules before applying.</p>}
        <div className="catalog-grid">{relevantMatches.map((match) => {
          const [label, tone] = labels[match.status];
          return <AnimatedCard as="article" className="scheme-card" key={match.id}
            initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }} transition={{ duration: .24 }}>
            <h3>{match.title}</h3>
            <div className="match-meta"><span>{match.category}</span><strong className={`status-label status-label--${tone}`}>{label}</strong></div>
            <p>{match.description}</p>
            {(match.match_reasons.length > 0 || match.reason !== match.description) && <details className="match-explanation">
              <summary>Why this matches</summary>
              {match.match_reasons.length > 0 && (
              <ul>{match.match_reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              )}
              {match.reason !== match.description && <p>{match.reason}</p>}
            </details>}
            <p className="hint">Policy version · {match.version}</p>
            <div className="source-actions match-actions">
              {match.application_url && <a className="official-link" href={match.application_url}>Apply on official portal</a>}
              <a className={match.application_url ? undefined : "official-link"} href={match.url}>
                Official guidelines <ExternalLink size={15} aria-hidden="true" />
              </a>
              {hasStatus(match.id) && <Button type="button" disabled={busy} onClick={() => onStatus(match.id)}>Check application status</Button>}
            </div>
            {match.findings.length > 0 && <details>
              <summary>See checked criteria</summary>
              <ul className="findings">{match.findings.map((finding) => <li key={finding.label}>
                <strong>{finding.passed === null ? "Unanswered" : finding.passed ? "Met" : "Unmet"}</strong>
                <span>{finding.label} (<a href={finding.citation.url}>source</a>)</span>
              </li>)}</ul>
            </details>}
          </AnimatedCard>;
        })}</div>
      </section>}
    </section>}
  </>;
}
