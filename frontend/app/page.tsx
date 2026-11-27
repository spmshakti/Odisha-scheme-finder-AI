"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, CalendarDays, CircleAlert, Landmark, Map, MessageCircle, Search } from "lucide-react";
import { Alert, Button, Card, Textarea } from "../components/ui";
import { DiscoveryForm, type SchemeMatch } from "../components/scheme-check";
import { DistrictExplorer } from "../components/district-explorer";
import { SchemeDirectories } from "../components/scheme-directories";
import { ThemeToggle } from "../components/theme-toggle";
import { VoiceInput } from "../components/voice-input";
import { failureLabel, SearchProgress, type SearchFailure, type SearchStep } from "../components/search-progress";

const scholarshipPortal = "https://scholarship.odisha.gov.in/";
const prompts = [
  ["Training for girls", "What support does Sudakshya offer girls?"],
  ["SUBHADRA benefits", "Who can check SUBHADRA benefits?"],
  ["Farmer support", "Who can get support under CM KISAN?"],
  ["Rural housing", "What housing help is available for families in rural Odisha?"],
] as const;
const statusSchemes = [
  { id: "ug-merit", title: "e-Medhabruti UG Merit" },
  { id: "gopabandhu", title: "Gopabandhu Sikhya Sahayata Yojana" },
] as const;
type StatusScheme = (typeof statusSchemes)[number]["id"];
type Source = { id: string; title: string; version: string; url: string };
type Scheme = Source & { description: string; category?: string; application_url?: string };
type Passage = Source & { topic: string; text: string };
const answerLabels = {
  generated: "AI-assisted answer",
  retrieval: "Matching policy passages",
  no_evidence: "No supporting evidence",
};
const searchLabels = {
  semantic: "Sources matched by meaning",
  keyword: "Sources matched by keywords",
};
type Answer = { search_mode: keyof typeof searchLabels; answer: string; mode: keyof typeof answerLabels; citations: Passage[]; application_window?: ApplicationWindow };
type SearchReport = { input_mode: "combined" | "profile" | "question"; passage_count: number; failures?: SearchFailure[] };
type DiscoveryResult = { answer: Answer; schemes: SchemeMatch[]; search: SearchReport };
type DiscoveryEvent = SearchStep | { type: "result"; result: DiscoveryResult };
const inputLabels = { combined: "Question and profile", profile: "Profile only", question: "Question only" };
type ApplicationWindow = {
  status: "open" | "upcoming" | "closed" | "unverified";
  academic_year: string;
  application_type: "fresh" | "renewal";
  checked_at: string;
  opens_on: string | null;
  closes_on: string | null;
  source_url: string;
  source_title: string | null;
  reason: string;
};
type Tool = "districts" | "discover" | "browse" | "status";
const tools = [
  ["districts", "Explore Odisha", Map],
  ["discover", "Discover schemes", MessageCircle],
  ["browse", "Find a scheme", Search],
  ["status", "Application status", CalendarDays],
] as const;

function WindowResult({ result }: { result: ApplicationWindow }) {
  const labels = {
    open: "Open",
    upcoming: "Upcoming",
    closed: "Closed",
    unverified: "Unverified",
  };
  return <Card className="result window-result" aria-live="polite">
    <h3>Application status</h3>
    <p><strong className={`status-label status-label--${result.status}`}>{labels[result.status]}</strong> AY {result.academic_year} · {result.application_type === "fresh" ? "Fresh application" : "Renewal"}</p>
    {result.opens_on && result.closes_on && <p>{result.opens_on} to {result.closes_on}</p>}
    {result.status === "unverified" && <p>We couldn’t verify the current application window.</p>}
    <p>{result.reason}</p>
    <p>Checked {new Date(result.checked_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>
    <div className="source-actions">
      <a href={result.source_url}>{result.source_title ?? "Official notice archive"}</a>
      {result.status === "unverified" && <a href={scholarshipPortal}>Odisha State Scholarship Portal</a>}
    </div>
  </Card>;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api" + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  if (!response.ok) throw new Error("Request failed");
  return response.json();
}

async function readDiscovery(body: object, onProgress: (step: SearchStep) => void): Promise<DiscoveryResult> {
  const response = await fetch("/api/discover/stream", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) throw new Error("Search request failed");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let partial = "";
  let result: DiscoveryResult | undefined;
  function consume(line: string) {
    if (!line.trim()) return;
    const event = JSON.parse(line) as DiscoveryEvent;
    if (event.type === "progress") onProgress(event);
    if (event.type === "result") result = event.result;
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (partial + value).split("\n");
      partial = lines.pop() ?? "";
      lines.forEach(consume);
    }
    consume(partial);
  } finally {
    reader.releaseLock();
  }
  if (!result) throw new Error("Search ended before results arrived");
  return result;
}

export default function Home() {
  const [tool, setTool] = useState<Tool>("districts");
  const [question, setQuestion] = useState("");
  const [listening, setListening] = useState(false);
  const [answer, setAnswer] = useState<Answer>();
  const [searchReport, setSearchReport] = useState<SearchReport>();
  const [searchSteps, setSearchSteps] = useState<SearchStep[]>([]);
  const [check, setCheck] = useState<SchemeMatch[]>();
  const [windowStatus, setWindowStatus] = useState<ApplicationWindow>();
  const [statusScheme, setStatusScheme] = useState<StatusScheme>("ug-merit");
  const [applicationType, setApplicationType] = useState<ApplicationWindow["application_type"]>("fresh");
  const [schemes, setSchemes] = useState<Scheme[]>();
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [schemeSearch, setSchemeSearch] = useState("");
  const [category, setCategory] = useState("");
  const [pending, setPending] = useState<Tool>();
  const [errors, setErrors] = useState<Partial<Record<Tool, boolean>>>({});
  const categories = Array.from(new Set(schemes?.flatMap((item) => item.category ? [item.category] : []))).sort();
  const search = schemeSearch.trim().toLowerCase();
  const matchingSchemes = schemes?.filter((item) =>
    item.category && (!category || item.category === category)
    && `${item.title} ${item.category} ${item.description}`.toLowerCase().includes(search)
  );
  const applicationGuide = schemes?.find(({ id }) => id === "portal");

  useEffect(() => {
    if ((tool !== "browse" && tool !== "districts") || schemes) return;
    let active = true;
    api<Scheme[]>("/schemes")
      .then((data) => { if (active) setSchemes(data); })
      .catch(() => { if (active) setErrors((previous) => ({ ...previous, [tool]: true })); });
    return () => { active = false; };
  }, [tool, schemes, catalogAttempt]);

  async function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (listening || pending) return;
    const text = question.trim();
    if (text && text.length < 3) {
      const field = event.currentTarget.querySelector<HTMLTextAreaElement>("#question");
      field?.setCustomValidity("Enter at least three characters or leave the question blank.");
      field?.reportValidity();
      return;
    }
    const form = new FormData(event.currentTarget);
    const profile = form.has("odisha_resident") ? {
      odisha_resident: form.get("odisha_resident") === "yes",
      groups: form.getAll("groups"),
      support_options: form.getAll("support_options"),
      age: form.get("age") ? Number(form.get("age")) : null,
      ...Object.fromEntries(["first_year", "recognized_degree", "qualifying_class_xii", "receives_pension", "disability_certificate"].map((name) => {
        const answer = form.get(name);
        return [name, answer ? answer === "yes" : null];
      })),
      ...Object.fromEntries(["annual_income", "marks"].map((name) => {
        const band = form.get(name);
        return [name, band === "exact" ? Number(form.get(`${name}_exact`)) : band || null];
      })),
    } : null;
    await runDiscovery(text, profile);
  }

  async function runDiscovery(text: string, profile: object | null) {
    if (!text && !profile) return;
    setPending("discover");
    setSearchSteps([]);
    setSearchReport(undefined);
    setAnswer(undefined);
    setCheck(undefined);
    setErrors((previous) => ({ ...previous, discover: false }));
    try {
      const result = await readDiscovery({
        question: text || null,
        profile,
      }, (step) => setSearchSteps((current) => current.some((entry) => entry.stage === step.stage)
        ? current.map((entry) => entry.stage === step.stage ? step : entry)
        : [...current, step]));
      setAnswer(result.answer);
      setCheck(result.schemes);
      setSearchReport(result.search);
    } catch {
      setErrors((previous) => ({ ...previous, discover: true }));
    } finally {
      setPending(undefined);
    }
  }

  function selectStatusScheme(scheme: StatusScheme) {
    setStatusScheme(scheme);
    setWindowStatus(undefined);
    setErrors((previous) => ({ ...previous, status: false }));
  }

  async function lookupWindow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams({ application_type: applicationType });
    setPending("status");
    setWindowStatus(undefined);
    setErrors((previous) => ({ ...previous, status: false }));
    try {
      setWindowStatus(await api<ApplicationWindow>(`/schemes/${statusScheme}/application-window?${query}`));
    } catch {
      setErrors((previous) => ({ ...previous, status: true }));
    } finally {
      setPending(undefined);
    }
  }

  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <div className="header-inner">
        <strong className="brand"><span className="brand-icon"><Landmark aria-hidden="true" /></span>Odisha Scheme Finder</strong>
        <ThemeToggle />
      </div>
    </header>
    <main id="main" tabIndex={-1}>
      <nav className="tool-nav" aria-label="Scheme finder tools">
        {tools.map(([id, label, Icon]) =>
          <Button variant="ghost" type="button" key={id} aria-pressed={tool === id} onClick={() => {
            if (tool !== id && (id === "browse" || id === "districts")) setErrors((previous) => ({ ...previous, [id]: false }));
            setTool(id);
          }}><span className="tool-nav-icon"><Icon size={18} aria-hidden="true" /></span>{label}</Button>
        )}
      </nav>
      <Card className="panel">
        {errors[tool] && <Alert>
          <CircleAlert size={19} aria-hidden="true" />
          <div>
            <p>The scheme finder couldn’t load this information. Please try again.</p>
            {(tool === "browse" || tool === "districts") && <Button type="button" className="catalog-retry" onClick={() => {
              setErrors((previous) => ({ ...previous, [tool]: false }));
              setCatalogAttempt((attempt) => attempt + 1);
            }}>Retry catalog</Button>}
          </div>
        </Alert>}
        {tool === "districts" && <DistrictExplorer schemes={schemes} loading={!schemes && !errors.districts} busy={!!pending}
          onSearch={(text) => {
            if (pending) return;
            setQuestion(text);
            setTool("discover");
            requestAnimationFrame(() => document.getElementById("discover-heading")?.focus());
            void runDiscovery(text, null);
          }}
          onBrowse={() => {
            setErrors((previous) => ({ ...previous, browse: false }));
            setTool("browse");
          }}
          onDiscover={(district) => {
            if (pending) return;
            setQuestion(`What government schemes should I check in ${district} district, Odisha?`);
            setAnswer(undefined);
            setCheck(undefined);
            setSearchReport(undefined);
            setTool("discover");
            requestAnimationFrame(() => document.getElementById("question")?.focus());
          }} />}
        {tool === "discover" && <DiscoveryForm
          busy={!!pending || listening}
          pending={pending === "discover"}
          hasQuestion={question.trim().length > 0}
          matches={check}
          progress={pending === "discover" && <SearchProgress steps={searchSteps} />}
          onSubmit={discover}
          onEdit={() => {
            setAnswer(undefined);
            setCheck(undefined);
            if (errors.discover) setErrors((previous) => ({ ...previous, discover: false }));
          }}
          questionInput={<div className="discovery-composer">
            <div className="question-editor">
            <label htmlFor="question">What would you like to find? <span className="hint">(optional)</span></label>
            <div className="question-field">
              <Textarea id="question" aria-describedby="question-hint" placeholder="For example, what housing help is there for a family in a village?" value={question}
                onChange={(event) => {
                  event.target.setCustomValidity("");
                  setQuestion(event.target.value);
                }} maxLength={600} readOnly={pending === "discover"} />
              <VoiceInput disabled={!!pending} listening={listening} onListeningChange={setListening} onTranscript={(text) => {
                const field = document.querySelector<HTMLTextAreaElement>("#question");
                field?.setCustomValidity("");
                setQuestion((draft) => [draft.trim(), text].filter(Boolean).join(" ").slice(0, 600));
                setAnswer(undefined);
                setCheck(undefined);
                field?.focus();
              }} />
            </div>
            <p id="question-hint" className="hint">Your question may be processed by AI. Avoid sharing Aadhaar, bank details, or other personal identifiers.</p>
            </div>
            <aside className="topic-panel" aria-labelledby="topic-heading">
              <h3 id="topic-heading">Start with a topic</h3>
              <div className="suggestions">{prompts.map(([label, prompt]) => <Button key={prompt} type="button" disabled={!!pending || listening} onClick={() => {
              const field = document.querySelector<HTMLTextAreaElement>("#question");
              field?.setCustomValidity("");
              setQuestion(prompt);
              setAnswer(undefined);
              setCheck(undefined);
              field?.focus();
              }}>{label}<ArrowUpRight size={15} aria-hidden="true" /></Button>)}</div>
            </aside>
          </div>}
          answer={answer && <>
            <section className="result answer-result">
              <h3>{answerLabels[answer.mode]}</h3>
              <p className="hint">{searchLabels[answer.search_mode]}</p>
              <p>{answer.answer}</p>
              {!!searchReport?.failures?.length && <ul className="search-failure-notes" aria-label="Search fallbacks">
                {searchReport.failures.map((failure) => <li key={failure.stage}>{failureLabel(failure)}</li>)}
              </ul>}
              {answer.citations.length > 0 && <details className="answer-sources">
                <summary>View policy sources ({answer.citations.length})</summary>
                {answer.citations.map((item) => <Card as="article" className="citation" key={item.id}>
                <h4>{item.topic}</h4><p>{item.text}</p><a href={item.url}>{item.title} · {item.version}</a>
                </Card>)}
              </details>}
            </section>
            {answer.application_window && <WindowResult result={answer.application_window} />}
            {searchReport && <details className="search-report">
              <summary>How this search worked</summary>
              <dl>
                <div><dt>Input used</dt><dd>{inputLabels[searchReport.input_mode]}</dd></div>
                <div><dt>Policy search</dt><dd>{searchLabels[answer.search_mode]}</dd></div>
                <div><dt>Passages found</dt><dd>{searchReport.passage_count}</dd></div>
                <div><dt>Answer</dt><dd>{answerLabels[answer.mode]}</dd></div>
              </dl>
              <p className="hint">Scheme cards combine matched policy passages and applicable profile rules. Check the official source before applying.</p>
            </details>}
          </>}
        />}
        {tool === "status" && <>
          <h1 className="tool-title">Check application dates</h1>
          <p className="hint">Available for e-Medhabruti UG Merit and Gopabandhu.</p>
          <form onSubmit={lookupWindow} className="check-form">
            <label>Scheme
              <select name="scheme" disabled={pending === "status"} value={statusScheme} onChange={(event) => {
                const scheme = statusSchemes.find(({ id }) => id === event.target.value);
                if (scheme) selectStatusScheme(scheme.id);
              }}>
                {statusSchemes.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
              </select>
            </label>
            <label>Application type
              <select name="application_type" disabled={pending === "status"} value={applicationType} onChange={(event) => {
                setApplicationType(event.target.value === "renewal" ? "renewal" : "fresh");
                setWindowStatus(undefined);
                setErrors((previous) => ({ ...previous, status: false }));
              }}>
                <option value="fresh">Fresh application</option>
                <option value="renewal">Renewal</option>
              </select>
            </label>
            <Button variant="primary" type="submit" disabled={!!pending}>Check latest status</Button>
          </form>
          {pending === "status" && <p className="hint" role="status">Checking notices…</p>}
          {windowStatus && <WindowResult result={windowStatus} />}
        </>}
        {tool === "browse" && <>
          <h1 className="tool-title">Find a scheme</h1>
          {!schemes && !errors.browse && <p role="status">Loading schemes…</p>}
          {schemes && <div className="catalog-filters">
            <label>Search schemes
              <input type="search" value={schemeSearch} onChange={(event) => setSchemeSearch(event.target.value)} />
            </label>
            <label>Category
              <select value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">All categories</option>
                {categories.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>}
          {matchingSchemes?.length === 0 && <p role="status">No schemes match your search and category.</p>}
          {!!matchingSchemes?.length && <p className="hint" role="status">{matchingSchemes.length} {matchingSchemes.length === 1 ? "scheme" : "schemes"}</p>}
          <div className="catalog-grid">{matchingSchemes?.map((item) => {
            const statusOption = statusSchemes.find(({ id }) => id === item.id);
            return <Card as="article" className="scheme-card" key={item.id}>
              <h3>{item.title}</h3>
              <p className="hint">{item.category}</p>
              <p>{item.description}</p>
              <div className="source-actions">
                <a href={item.url}>Official guideline · {item.version}</a>
                {item.application_url && <a href={item.application_url}>Official application portal</a>}
                {statusOption && <Button type="button" disabled={pending === "status"} onClick={() => {
                  selectStatusScheme(statusOption.id);
                  setApplicationType("fresh");
                  setTool("status");
                }}>Check application status</Button>}
              </div>
            </Card>;
          })}</div>
          {applicationGuide && <p className="hint"><a href={applicationGuide.url}>How to apply for scholarships on the state portal</a></p>}
          <SchemeDirectories />
        </>}
      </Card>
    </main>
    <footer>Independent guide to Odisha government schemes. Verify eligibility and dates with the official source for each scheme.</footer>
  </>;
}
