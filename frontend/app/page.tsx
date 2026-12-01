"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AssistantRuntimeProvider, ThreadPrimitive, useExternalStoreRuntime, type ThreadMessageLike } from "@assistant-ui/react";
import { ArrowDown, ArrowUpRight, BookOpen, CircleAlert, FileCheck2, Landmark, Search, Sparkles } from "lucide-react";
import { animate, useReducedMotion } from "motion/react";
import { Alert, Button, Card, Textarea } from "../components/ui";
import { Bubble, BubbleContent, Message, MessageContent } from "../components/ui/message";
import { DiscoveryForm, type SchemeMatch } from "../components/scheme-check";
import { DistrictPicker } from "../components/district-explorer";
import { SchemeDirectories } from "../components/scheme-directories";
import { ThemeToggle } from "../components/theme-toggle";
import { VoiceInput } from "../components/voice-input";
import { RefinementChat, searchDetails, type RefinementProfile } from "../components/refinement-chat";
import { failureLabel, type SearchFailure, type SearchStep } from "../components/search-progress";

const scholarshipPortal = "https://scholarship.odisha.gov.in/";
const starterQuestions = ["Help paying for college", "Support for farmers", "SUBHADRA eligibility"];
const statusSchemes = [
  { id: "ug-merit", title: "e-Medhabruti UG Merit" },
  { id: "gopabandhu", title: "Gopabandhu Sikhya Sahayata Yojana" },
] as const;
type StatusScheme = (typeof statusSchemes)[number]["id"];
type Source = { id: string; title: string; version: string; url: string };
type Scheme = Source & { description: string; category?: string; application_url?: string };
type Passage = Source & { topic: string; text: string; page?: number | null };
const answerLabels = {
  generated: "AI-assisted answer",
  retrieval: "Matching policy passages",
  no_evidence: "No supporting evidence",
};
const searchLabels = {
  hybrid: "Sources matched by keywords and meaning",
  dense: "Sources matched by meaning",
  bm25: "Sources ranked by keyword relevance",
  keyword: "Sources matched by keywords",
};
type Answer = { search_mode: keyof typeof searchLabels; answer: string; mode: keyof typeof answerLabels; citations: Passage[]; application_window?: ApplicationWindow };
type SearchReport = { input_mode: "combined" | "profile" | "question"; passage_count: number; failures?: SearchFailure[] };
type DiscoveryResult = { answer: Answer; schemes: SchemeMatch[]; search: SearchReport };
type DiscoveryEvent = SearchStep | { type: "result"; result: DiscoveryResult };
type SearchTurn = { id: number; text: string; district: string; profile: object | null };
type CompletedTurn = SearchTurn & { answer: Answer; schemes: string[] };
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
type Tool = "discover" | "browse" | "status";
const tools = [
  ["discover", "Search", Search],
  ["browse", "Browse all schemes", Search],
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

function searchPrompt(turn: SearchTurn) {
  return turn.text || (turn.district ? `Find schemes in ${turn.district}` : "Find schemes for my profile");
}

function ChatBubble({ user, children }: { user?: boolean; children: React.ReactNode }) {
  const align = user ? "end" : "start";
  return <Message align={align}><MessageContent><Bubble align={align}>
    <BubbleContent className={user ? "chat-question" : "chat-reply"}>{children}</BubbleContent>
  </Bubble></MessageContent></Message>;
}

function ChatReply({ text, revealed, onReveal }: { text: string; revealed: boolean; onReveal: (value: boolean) => void }) {
  const [visibleWords, setVisibleWords] = useState(0);
  const reducedMotion = useReducedMotion();
  const words = text.match(/\S+\s*|\s+/g) ?? [];

  useEffect(() => {
    if (revealed) return;
    const wordCount = text.match(/\S+\s*|\s+/g)?.length ?? 0;
    const animation = animate(0, wordCount, {
      duration: reducedMotion ? 0 : Math.min(wordCount * .03, 1.6),
      ease: "linear",
      onUpdate: (value) => setVisibleWords(Math.ceil(value)),
      onComplete: () => onReveal(true),
    });
    return () => animation.stop();
  }, [onReveal, reducedMotion, revealed, text]);

  return <>
    <p className="visually-hidden">{text}</p>
    <p className="chat-text" aria-hidden="true">{revealed ? text : words.slice(0, visibleWords).join("")}</p>
    {!revealed && <Button type="button" variant="ghost" className="chat-skip" onClick={(event) => {
      event.currentTarget.closest("section")?.querySelector("h2")?.focus();
      onReveal(true);
    }}>Show full answer</Button>}
  </>;
}

function AssistantProgress({ stage }: { stage: SearchStep["stage"] }) {
  const drafting = stage === "generate";
  const checking = stage === "notices";
  const Icon = drafting ? Sparkles : checking ? FileCheck2 : Search;
  return <div className="chat-reply chat-reply--pending" role="status" aria-atomic="true">
    <span className="assistant-emblem" aria-hidden="true"><Icon size={19} /></span>
    <span>{drafting ? "Drafting an answer from policy sources" : checking ? "Checking official notices" : "Finding policy sources"}</span>
    <span className="chat-thinking" aria-hidden="true"><i /><i /><i /></span>
  </div>;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api" + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  if (!response.ok) throw new Error("Request failed");
  return response.json();
}

async function readDiscovery(body: object, onStage: (stage: SearchStep["stage"]) => void): Promise<DiscoveryResult> {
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
    if (event.type === "result") result = event.result;
    else onStage(event.stage);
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
  const [tool, setTool] = useState<Tool>("discover");
  const [question, setQuestion] = useState("");
  const [questionError, setQuestionError] = useState("");
  const [district, setDistrict] = useState("");
  const [profile, setProfile] = useState<RefinementProfile>({});
  const [listening, setListening] = useState(false);
  const [answer, setAnswer] = useState<Answer>();
  const [submittedSearch, setSubmittedSearch] = useState<SearchTurn>();
  const chatOpen = Boolean(submittedSearch);
  const [history, setHistory] = useState<CompletedTurn[]>([]);
  const [followingUp, setFollowingUp] = useState(false);
  const [followUpText, setFollowUpText] = useState("");
  const [followUpError, setFollowUpError] = useState(false);
  const followUpInput = useRef<HTMLTextAreaElement>(null);
  const followUpButton = useRef<HTMLButtonElement>(null);
  const nextTurn = useRef(0);
  const lastDiscoveryRequest = useRef<object | null>(null);
  const [stage, setStage] = useState<SearchStep["stage"]>("prepare");
  const [replyShown, setReplyShown] = useState(false);
  const [searchReport, setSearchReport] = useState<SearchReport>();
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
  const searchBusy = !!pending || listening || Boolean(answer && !replyShown);
  const messages = useMemo<ThreadMessageLike[]>(() => {
    const earlier: ThreadMessageLike[] = history.flatMap((turn) => [
      { id: `user-${turn.id}`, role: "user" as const, content: searchPrompt(turn) },
      { id: `answer-${turn.id}`, role: "assistant" as const, content: turn.answer.answer },
    ]);
    if (submittedSearch) {
      earlier.push({ id: `user-${submittedSearch.id}`, role: "user", content: searchPrompt(submittedSearch) });
      if (answer) earlier.push({ id: `answer-${submittedSearch.id}`, role: "assistant", content: answer.answer });
    }
    return earlier;
  }, [answer, history, submittedSearch]);
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message) => message,
    isRunning: pending === "discover",
    onNew: async (message) => {
      const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ").trim();
      await runDiscovery(text, searchDetails(profile), district);
    },
  });

  useEffect(() => {
    if (!submittedSearch || !chatOpen || tool !== "discover") return;
    const frame = requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!document.getElementById("answer-heading") && !document.getElementById("retry-search")) {
        document.getElementById("chat-heading")?.focus({ preventScroll: true });
      }
      document.getElementById("search-chat")?.scrollIntoView({ block: "start", behavior: reducedMotion ? "instant" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [submittedSearch, chatOpen, tool]);

  useEffect(() => {
    if (tool !== "discover" || !chatOpen) return;
    if (answer) {
      const heading = document.getElementById("answer-heading");
      heading?.focus({ preventScroll: true });
      if (heading && heading.getBoundingClientRect().bottom > window.innerHeight) {
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        heading.scrollIntoView({ block: "center", behavior: reducedMotion ? "instant" : "smooth" });
      }
    }
    if (errors.discover) document.getElementById("retry-search")?.focus({ preventScroll: true });
  }, [answer, errors.discover, tool, chatOpen]);

  useEffect(() => {
    if (tool !== "browse" || schemes) return;
    let active = true;
    api<Scheme[]>("/schemes")
      .then((data) => { if (active) setSchemes(data); })
      .catch(() => { if (active) setErrors((previous) => ({ ...previous, [tool]: true })); });
    return () => { active = false; };
  }, [tool, schemes, catalogAttempt]);

  async function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (text) runtime.thread.append(text);
    else await runDiscovery("", searchDetails(profile), district);
  }

  async function runDiscovery(text: string, profile: object | null, location: string, mode: "new" | "follow-up" = "new") {
    if (listening || pending) return;
    if ((!text && !profile && !location) || (text && text.length < 3)) {
      setQuestionError(text ? "Enter at least three characters." : "Enter a question or select a district.");
      document.getElementById("question")?.focus();
      return;
    }
    const context = mode === "new" ? [] : [...history];
    if (mode === "follow-up" && submittedSearch && answer) {
      const schemes = answer.citations.length ? answer.citations : (check ?? []).filter((item) => item.relevant);
      context.push({ ...submittedSearch, answer, schemes: [...new Set(schemes.map((item) => item.title))].slice(0, 3) });
    }
    const recent = context.slice(-3);
    setHistory(recent);
    setSubmittedSearch({ id: ++nextTurn.current, text, district: location, profile });
    lastDiscoveryRequest.current = {
      question: text || null,
      profile,
      district: location || null,
      follow_up: recent.length ? {
        questions: recent.map((turn) => searchPrompt(turn).slice(0, 600)),
        schemes: (recent.at(-1)?.schemes ?? []).map((title) => title.slice(0, 150)),
      } : undefined,
    };
    await submitDiscovery(lastDiscoveryRequest.current);
  }

  async function submitDiscovery(body: object) {
    if (listening || pending) return;
    setFollowingUp(false);
    setFollowUpText("");
    setFollowUpError(false);
    setPending("discover");
    setQuestionError("");
    setStage("prepare");
    setReplyShown(false);
    setSearchReport(undefined);
    setAnswer(undefined);
    setCheck(undefined);
    setErrors((previous) => ({ ...previous, discover: false }));
    try {
      const result = await readDiscovery(body, setStage);
      setReplyShown(result.answer.mode !== "generated");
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

  function openStatus(id: string) {
    const scheme = statusSchemes.find((item) => item.id === id);
    if (!scheme) return;
    selectStatusScheme(scheme.id);
    setApplicationType("fresh");
    setTool("status");
    requestAnimationFrame(() => document.getElementById("status-heading")?.focus());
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
            if (tool !== id && id === "browse") setErrors((previous) => ({ ...previous, [id]: false }));
            setTool(id);
          }}><span className="tool-nav-icon"><Icon size={18} aria-hidden="true" /></span>{label}</Button>
        )}
      </nav>
      {tool === "discover" && <section className="scheme-landing" aria-labelledby="landing-heading">
        <h1 id="landing-heading">Find government schemes in Odisha</h1>
        <p>Explore benefits and services from the Odisha government. Get help finding schemes that fit your needs, with links to official guidelines and application portals.</p>
        <a href="#scheme-search" className="button button--primary" onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const target = document.getElementById("scheme-search");
          if (!target) return;
          event.preventDefault();
          document.getElementById("discover-heading")?.focus({ preventScroll: true });
          const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          target.scrollIntoView({ block: "start", behavior: reducedMotion ? "instant" : "smooth" });
        }}>Find schemes <ArrowDown size={17} aria-hidden="true" /></a>
      </section>}
      <Card id={tool === "discover" ? "scheme-search" : undefined} className="panel">
        {tool !== "discover" && errors[tool] && <Alert>
          <CircleAlert size={19} aria-hidden="true" />
          <div>
            <p>The scheme finder couldn’t load this information. Please try again.</p>
            {tool === "browse" && <Button type="button" className="catalog-retry" onClick={() => {
              setErrors((previous) => ({ ...previous, [tool]: false }));
              setCatalogAttempt((attempt) => attempt + 1);
            }}>Retry catalog</Button>}
          </div>
        </Alert>}
        {tool === "discover" && <AssistantRuntimeProvider runtime={runtime}><DiscoveryForm
          busy={searchBusy}
          chatOpen={chatOpen}
          onEditSearch={() => {
            document.getElementById("question")?.focus();
          }}
          onStatus={openStatus}
          hasStatus={(id) => statusSchemes.some((scheme) => scheme.id === id)}
          matches={replyShown ? check : undefined}
          submittedQuestion={<>
            {history.length > 0 && <details className="search-report conversation-history">
              <summary>Earlier messages</summary>
              <ThreadPrimitive.Messages>{({ message }) => {
                if (message.id === `user-${submittedSearch?.id}`
                    || message.id === `answer-${submittedSearch?.id}`
                    || message.role === "system") return null;
                const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join(" ");
                const turn = history.find((item) => message.id === `answer-${item.id}`);
                return <ChatBubble user={message.role === "user"}>
                  <span className="visually-hidden">{message.role === "user" ? "Your search: " : "Earlier answer: "}</span>
                  <p>{text}</p>
                  {turn?.answer.citations.map((source) => <p key={source.id}><a href={source.page
                    ? source.url.split("#")[0] + "#page=" + source.page : source.url}>{source.title} · {source.version}</a></p>)}
                </ChatBubble>;
              }}</ThreadPrimitive.Messages>
            </details>}
            {submittedSearch && (pending === "discover" || answer || errors.discover) && <div id="latest-search"><ChatBubble user>
              <span className="visually-hidden">Your search: </span>{searchPrompt(submittedSearch)}
              {submittedSearch.text && submittedSearch.district && <span className="chat-location">{submittedSearch.district} district</span>}
            </ChatBubble></div>}
          </>}
          onSubmit={discover}
          onEdit={() => {
            if (questionError) setQuestionError("");
          }}
          questionInput={<div className="search-composer">
            <DistrictPicker value={district} disabled={pending === "discover"} onChange={setDistrict} />
            <div className="question-editor">
            <label htmlFor="question">What help do you need?</label>
            <div className="question-field">
              <Textarea id="question" name="question" autoComplete="off"
                aria-describedby={questionError ? "question-error question-hint" : "question-hint"} aria-invalid={Boolean(questionError)}
                placeholder="Ask about a scheme or the help you need…" value={question}
                onChange={(event) => setQuestion(event.target.value)} maxLength={600} readOnly={pending === "discover"} />
              <div className="composer-actions">
              <VoiceInput disabled={!!pending} listening={listening} onListeningChange={setListening} onTranscript={(text) => {
                const field = document.querySelector<HTMLTextAreaElement>("#question");
                setQuestionError("");
                setQuestion((draft) => [draft.trim(), text].filter(Boolean).join(" ").slice(0, 600));
                setAnswer(undefined);
                setCheck(undefined);
                field?.focus();
              }} />
                <RefinementChat busy={searchBusy} profile={profile} setProfile={setProfile} />
                <Button variant="primary" type="submit" disabled={searchBusy}>
                  Find schemes <ArrowUpRight size={17} aria-hidden="true" />
                </Button>
              </div>
            </div>
            {questionError && <p className="question-error" id="question-error" role="alert">{questionError}</p>}
            <p id="question-hint" className="hint">AI may process your question. Leave out Aadhaar, bank details, and other personal identifiers.</p>
            {!question.trim() && <div className="suggestions" aria-label="Example searches">
              {starterQuestions.map((example) => <Button type="button" key={example} disabled={searchBusy} onClick={() => {
                const field = document.querySelector<HTMLTextAreaElement>("#question");
                setQuestionError("");
                setQuestion(example);
                field?.focus();
              }}>{example}</Button>)}
            </div>}
            </div>
          </div>}
          answer={pending === "discover" ? <AssistantProgress stage={stage} /> : errors.discover ? <Alert className="chat-search-error">
            <div>
              <strong>Schemes couldn’t load</strong>
              <p>Try this search again. Your question and selections are still here.</p>
              <Button id="retry-search" type="button" onClick={() => {
                if (lastDiscoveryRequest.current) void submitDiscovery(lastDiscoveryRequest.current);
              }}>Retry search</Button>
            </div>
          </Alert> : answer && <>
            <Message><MessageContent><Bubble>
            <BubbleContent render={<section />} className="chat-reply" aria-labelledby="answer-heading">
              <div className="assistant-heading">
                <span className="assistant-emblem" aria-hidden="true">
                  {answer.mode === "generated" ? <Sparkles size={19} /> : <BookOpen size={19} />}
                </span>
                <h2 id="answer-heading" tabIndex={-1}>{answerLabels[answer.mode]}</h2>
              </div>
              {answer.mode === "generated"
                ? <ChatReply text={answer.answer} revealed={replyShown} onReveal={setReplyShown} />
                : <p>{answer.answer}</p>}
              {replyShown && answer.citations.length > 0 && <div className="answer-sources">
                <ul className="policy-links" aria-label="Official sources">
                  {answer.citations.map((item) => <li key={item.id}>
                    <a href={item.page ? item.url.split("#")[0] + "#page=" + item.page : item.url}>
                      {item.title}{item.page ? <> · Page {item.page}</> : null}<ArrowUpRight size={14} aria-hidden="true" />
                    </a>
                  </li>)}
                </ul>
                <details>
                  <summary>Read policy excerpts</summary>
                  {answer.citations.map((item) => <Card as="article" className="citation" key={item.id}>
                    <h3>{item.topic}</h3>
                    <p className="hint">{item.title} · {item.version}</p>
                    <p>{item.text}</p>
                  </Card>)}
                </details>
              </div>}
              {replyShown && (followingUp ? <form className="follow-up-composer" onSubmit={(event) => {
                event.preventDefault();
                const text = followUpText.trim();
                if (text.length < 3) {
                  setFollowUpError(true);
                  followUpInput.current?.focus();
                } else if (!searchBusy && submittedSearch) {
                  void runDiscovery(text, submittedSearch.profile, submittedSearch.district, "follow-up");
                }
              }}>
                <label htmlFor="follow-up-question">Ask a follow-up</label>
                <Textarea ref={followUpInput} id="follow-up-question" name="follow-up-question" maxLength={600}
                  placeholder="What would you like to know next?"
                  value={followUpText} aria-invalid={followUpError}
                  aria-describedby={followUpError ? "follow-up-error" : undefined}
                  onChange={(event) => { setFollowUpText(event.target.value); setFollowUpError(false); }} />
                {followUpError && <p id="follow-up-error" role="alert" className="question-error">Enter at least three characters.</p>}
                <div className="chat-options">
                  <Button type="submit" variant="primary" disabled={searchBusy}>Send follow-up</Button>
                  <Button type="button" variant="ghost" onClick={() => {
                    setFollowingUp(false);
                    requestAnimationFrame(() => followUpButton.current?.focus());
                  }}>Cancel</Button>
                </div>
              </form> : <Button ref={followUpButton} type="button" variant="ghost" className="follow-up-action" onClick={() => {
                setFollowingUp(true);
                requestAnimationFrame(() => followUpInput.current?.focus());
              }}>Ask a follow-up</Button>)}
            </BubbleContent>
            </Bubble></MessageContent></Message>
            {replyShown && answer.application_window && <WindowResult result={answer.application_window} />}
            {replyShown && searchReport && <details className="search-report search-diagnostics">
              <summary>Search details</summary>
              <dl>
                <div><dt>Input used</dt><dd>{inputLabels[searchReport.input_mode]}</dd></div>
                <div><dt>Policy search</dt><dd>{searchLabels[answer.search_mode]}</dd></div>
                <div><dt>Passages found</dt><dd>{searchReport.passage_count}</dd></div>
                <div><dt>Answer</dt><dd>{answerLabels[answer.mode]}</dd></div>
              </dl>
              {!!searchReport?.failures?.length && <ul className="search-failure-notes" aria-label="Search fallbacks">
                {searchReport.failures.map((failure) => <li key={failure.stage}>{failureLabel(failure)}</li>)}
              </ul>}
            </details>}
          </>}
        /></AssistantRuntimeProvider>}
        {tool === "status" && <>
          <h1 id="status-heading" className="tool-title" tabIndex={-1}>Check application dates</h1>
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
          <h1 className="tool-title">Browse all schemes</h1>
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
                {statusOption && <Button type="button" disabled={pending === "status"} onClick={() => openStatus(statusOption.id)}>Check application status</Button>}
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
