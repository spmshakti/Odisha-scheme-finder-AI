"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useReducedMotion } from "motion/react";
import { AssistantRuntimeProvider, ThreadPrimitive, useExternalStoreRuntime, type ThreadMessageLike } from "@assistant-ui/react";
import { ArrowDown, ArrowUpRight, BookOpen, CircleAlert, FileCheck, Globe2, LayoutGrid, ListOrdered, LoaderCircle, MapPin, Search, Sparkles } from "lucide-react";
import { Alert, Button, Card, Textarea } from "../components/ui";
import { Bubble, BubbleContent, Message, MessageContent } from "../components/ui/message";
import { DiscoveryForm, type SchemeMatch } from "../components/scheme-check";
import { DistrictPicker } from "../components/district-explorer";
import { SchemeDirectories } from "../components/scheme-directories";
import { ThemeToggle } from "../components/theme-toggle";
import { VoiceInput } from "../components/voice-input";
import { RefinementChat, searchDetails, type RefinementProfile } from "../components/refinement-chat";
import { failureLabel, SearchProgress, updateSearchSteps, type SearchFailure, type SearchStep } from "../components/search-progress";

const starterQuestions = ["Help paying for college", "Support for farmers", "SUBHADRA eligibility"];
const noPolicyMatchMessage = "We’re unable to find any suitable policies for you right now.";
type Source = { id: string; title: string; version: string; url: string };
type Scheme = Source & { description: string; category?: string; application_url?: string };
type Passage = Source & { topic: string; text: string; page?: number | null; source?: "web" };
const answerLabels = {
  generated: "AI-assisted answer",
  retrieval: "Matching policy passages",
  no_evidence: "No supporting evidence",
};
const searchLabels = {
  hybrid: "Hybrid (keywords and meaning)",
  dense: "Semantic (meaning)",
  bm25: "Lexical (Qdrant BM25)",
  keyword: "Lexical (SQLite keywords)",
};
const webSearchLabels = {
  completed: "Completed",
  unavailable: "Unavailable",
  skipped: "Not run",
};
type Answer = { search_mode: keyof typeof searchLabels; answer: string; mode: keyof typeof answerLabels; citations: Passage[]; web_search?: "completed" | "unavailable" };
type SearchReport = { input_mode: "combined" | "profile" | "question"; passage_count: number; failures?: SearchFailure[] };
type DiscoveryResult = { answer: Answer; schemes: SchemeMatch[]; search: SearchReport };
type DiscoveryEvent = SearchStep | { type: "result"; result: DiscoveryResult };
type SearchTurn = { id: number; text: string; district: string; profile: object | null };
type CompletedTurn = SearchTurn & { answer: Answer; schemes: string[] };
const inputLabels = { combined: "Question and profile", profile: "Profile only", question: "Question only" };
type Tool = "discover" | "browse";

function KonarkMark() {
  return <svg viewBox="82 13 100 100" fill="none" stroke="currentColor"
    strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M87 101h93M93 95h81M99 88h69V66H99zM96 66h75l-8-7h-59zM104 59l7-8h45l7 8M111 51l7-8h31l7 8M118 43l6-8h19l6 8M124 35l5-7h9l5 7M133.5 28v-6" />
    <path d="M107 71v12m9-12v12m35-12v12m9-12v12m-34 5V73h15v15" />
  </svg>;
}

function DiscoveryHero() {
  const hero = useRef<HTMLElement>(null);
  const artwork = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const surface = hero.current;
    const card = artwork.current;
    if (!surface || !card) return;
    const motion = window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let frame = 0;
    let ready = false;
    let x = -7;
    let y = -12;
    let targetX = 0;
    let targetY = 0;

    function animate() {
      frame = 0;
      x += (targetX - x) * .08;
      y += (targetY - y) * .08;
      card?.style.setProperty("--paper-x", `${x}deg`);
      card?.style.setProperty("--paper-y", `${y}deg`);
      if (Math.abs(targetX - x) + Math.abs(targetY - y) > .05) frame = requestAnimationFrame(animate);
    }

    function move(event: PointerEvent) {
      if (!ready || !motion.matches || event.pointerType !== "mouse" || !surface) return;
      const bounds = surface.getBoundingClientRect();
      targetX = 10 * (.5 - (event.clientY - bounds.top) / bounds.height);
      targetY = 14 * ((event.clientX - bounds.left) / bounds.width - .5);
      if (!frame) frame = requestAnimationFrame(animate);
    }

    function reset() {
      targetX = 0;
      targetY = 0;
      if (ready && motion.matches && !frame) frame = requestAnimationFrame(animate);
    }

    const delay = window.setTimeout(() => {
      ready = true;
      reset();
    }, 900);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerleave", reset);
    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(frame);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerleave", reset);
    };
  }, []);

  return <section className="discovery-hero" aria-labelledby="discover-heading" ref={hero}>
    <div className="discovery-hero-copy">
      <h1 id="discover-heading">Find government <em>schemes in Odisha.</em></h1>
      <p>Check eligibility and find official application links. Start with a question or narrow your search by district.</p>
      <div className="discovery-hero-actions">
        <a className="button button--primary" href="#question">Ask a question <ArrowDown size={17} aria-hidden="true" /></a>
        <a className="button" href="#search-district"><MapPin size={17} aria-hidden="true" /> Choose a district</a>
      </div>
    </div>
    <div className="hero-papers" aria-hidden="true">
      <div className="hero-paper-stack" ref={artwork}>
        <div className="hero-policy-sheet">
          <KonarkMark />
          <span className="hero-policy-rules"><span /><span /><span /><span /></span>
          <FileCheck className="hero-policy-source" size={38} strokeWidth={1.35} />
        </div>
      </div>
    </div>
  </section>;
}

const searchFlow = [
  { id: "question", label: "Your question", icon: Search, detail: "The finder uses your question and any district or profile details you provide to look for relevant policies." },
  { id: "retrieval", label: "Policy library", icon: BookOpen, detail: "The finder searches indexed policy documents for passages with related terms or meaning. Hybrid search combines both methods." },
  { id: "web", label: "Web search", icon: Globe2, detail: "When enabled, web search runs alongside the policy library and can contribute additional evidence to the answer." },
  { id: "ranking", label: "Rank passages", icon: ListOrdered, detail: "The library ranks passages by how closely they match your search. In hybrid mode, it combines the keyword and meaning rankings." },
  { id: "answer", label: "Check sources", icon: FileCheck, detail: "Open the source links to read the policy text and check its version. The finder shows supporting passages or a summary when one is available." },
] as const;

function SearchFlow({ answer, report, openCatalog }: { answer: Answer | undefined; report: SearchReport | undefined; openCatalog: () => void }) {
  const [selected, setSelected] = useState<(typeof searchFlow)[number]["id"]>("question");
  const active = searchFlow.find((step) => step.id === selected)!;

  return <>
    <ol className="search-flow" aria-label="Explore the search workflow">
      {searchFlow.map(({ id, label, icon: Icon }, index) => (
        <li key={id} className="search-flow-node">
          <button type="button" aria-pressed={id === selected} aria-controls="search-flow-explanation"
            onClick={() => setSelected(id)}>
            <span className="search-flow-card-top">
              <span className="search-flow-number">0{index + 1}</span>
              <Icon size={27} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <span className="search-flow-label">{label}<ArrowUpRight size={16} aria-hidden="true" /></span>
          </button>
        </li>
      ))}
    </ol>
    <div id="search-flow-explanation" className="search-flow-explanation">
      <div className="search-flow-description">
        <div aria-live="polite" aria-atomic="true">
          <div key={active.id} className="search-flow-copy">
            <h3>{active.label}</h3>
            <p>{active.detail}</p>
            {answer && selected === "retrieval" && <p className="search-flow-result">Latest run · {searchLabels[answer.search_mode]}</p>}
            {answer && selected === "web" && <p className="search-flow-result">Latest run · {webSearchLabels[answer.web_search ?? "skipped"]}</p>}
            {report && selected === "ranking" && <p className="search-flow-result">Latest run · {report.passage_count} {report.passage_count === 1 ? "passage" : "passages"} found</p>}
          </div>
        </div>
        {selected === "retrieval" && <Button type="button" onClick={openCatalog}>Browse the policies <ArrowUpRight size={16} aria-hidden="true" /></Button>}
        {selected === "ranking" && <svg className="search-flow-ranking" viewBox="0 0 180 64" fill="none" aria-hidden="true">
          <path d="M3 56H177M3 35H177M3 14H177" className="ranking-guides" />
          <path d="M5 52C34 52 42 35 67 36S98 41 116 25 148 16 175 7" className="ranking-line" />
        </svg>}
      </div>
    </div>
  </>;
}

const tools = [
  ["discover", "Search", Search],
  ["browse", "Browse all schemes", LayoutGrid],
] as const;

function searchPrompt(turn: SearchTurn) {
  return turn.text || (turn.district ? `Find schemes in ${turn.district}` : "Find schemes for my profile");
}

function ChatBubble({ user, children }: { user?: boolean; children: React.ReactNode }) {
  const align = user ? "end" : "start";
  return <Message align={align}><MessageContent><Bubble align={align}>
    <BubbleContent className={user ? "chat-question" : "chat-reply"}>{children}</BubbleContent>
  </Bubble></MessageContent></Message>;
}

function PolicyPoints({ text }: { text: string }) {
  return <ul className="chat-policy-points">
    {text.split("\n").filter((line) => line.trim()).map((line, index) => (
      <li key={index}>{line.replace(/^•\s+/, "")}</li>
    ))}
  </ul>;
}

function RevealingPolicyPoints({ text, onComplete }: { text: string; onComplete: () => void }) {
  const reducedMotion = useReducedMotion();
  const wordEnds = useMemo(() => Array.from(text.matchAll(/\S+\s*/gu), (word) => word.index + word[0].length), [text]);
  const [shown, setShown] = useState(1);
  const complete = reducedMotion || shown >= wordEnds.length;

  useEffect(() => {
    if (complete) onComplete();
  }, [complete, onComplete]);

  useEffect(() => {
    if (complete) return;
    const wordsPerTick = Math.ceil(wordEnds.length / 150);
    const timer = window.setInterval(() => setShown((count) => count + wordsPerTick), 28);
    return () => window.clearInterval(timer);
  }, [complete, wordEnds.length]);

  return <>
    <div className="visually-hidden"><PolicyPoints text={text} /></div>
    <div aria-hidden="true">
      <PolicyPoints text={complete ? text : text.slice(0, wordEnds[shown - 1])} />
    </div>
  </>;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api" + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  if (!response.ok) throw new Error("Request failed");
  return response.json();
}

async function readDiscovery(body: object, onStep: (step: SearchStep) => void): Promise<DiscoveryResult> {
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
    else onStep(event);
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
  const [steps, setSteps] = useState<SearchStep[]>([]);
  const [revealingAnswer, setRevealingAnswer] = useState(false);
  const finishAnswerReveal = useCallback(() => setRevealingAnswer(false), []);
  const [searchReport, setSearchReport] = useState<SearchReport>();
  const [check, setCheck] = useState<SchemeMatch[]>();
  const hasPolicyMatches = check?.some((scheme) => scheme.relevant) ?? false;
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
  const searchBusy = !!pending || listening;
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
      if (!document.getElementById("answer-heading") && !document.getElementById("search-results-heading") && !document.getElementById("retry-search")) {
        document.getElementById("chat-heading")?.focus({ preventScroll: true });
      }
      document.getElementById("search-chat")?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [submittedSearch, chatOpen, tool]);

  useEffect(() => {
    if (tool !== "discover" || !chatOpen) return;
    if (answer) {
      const heading = document.getElementById(hasPolicyMatches ? "answer-heading" : "search-results-heading");
      heading?.focus({ preventScroll: true });
      if (heading && heading.getBoundingClientRect().bottom > window.innerHeight) {
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        heading.scrollIntoView({ block: "center", behavior: reducedMotion ? "instant" : "smooth" });
      }
    }
    if (errors.discover) document.getElementById("retry-search")?.focus({ preventScroll: true });
  }, [answer, errors.discover, tool, chatOpen, hasPolicyMatches]);

  useEffect(() => {
    void fetch("/api/schemes/refresh", { method: "POST", keepalive: true }).catch(() => {});
  }, []);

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
      const catalogCitations = answer.citations.filter((item) => item.source !== "web");
      const schemes = catalogCitations.length ? catalogCitations : (check ?? []).filter((item) => item.relevant);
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
    setSteps([]);
    setRevealingAnswer(false);
    setSearchReport(undefined);
    setAnswer(undefined);
    setCheck(undefined);
    setErrors((previous) => ({ ...previous, discover: false }));
    try {
      const result = await readDiscovery(body, (step) => {
        setSteps((previous) => updateSearchSteps(previous, step));
      });
      const matched = result.schemes.some((scheme) => scheme.relevant);
      setAnswer(matched ? result.answer : { ...result.answer, mode: "no_evidence", answer: noPolicyMatchMessage, citations: [] });
      setRevealingAnswer(matched && result.answer.mode === "generated");
      setCheck(result.schemes);
      setSearchReport(result.search);
    } catch {
      setErrors((previous) => ({ ...previous, discover: true }));
    } finally {
      setPending(undefined);
    }
  }

  function openCatalog() {
    if (tool !== "browse") {
      setErrors((previous) => ({ ...previous, browse: false }));
      setTool("browse");
    }
    requestAnimationFrame(() => document.getElementById("catalog-title")?.focus());
  }

  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <div className="header-inner">
        <strong className="brand"><span className="brand-icon"><KonarkMark /></span>Odisha Scheme Finder</strong>
        <nav className="tool-nav" aria-label="Scheme finder tools">
          {tools.map(([id, label, Icon]) =>
            <Button variant="ghost" type="button" key={id} aria-pressed={tool === id} onClick={() => {
              if (tool !== id && id === "browse") setErrors((previous) => ({ ...previous, [id]: false }));
              setTool(id);
            }}><Icon size={17} aria-hidden="true" />{label}</Button>
          )}
        </nav>
        <ThemeToggle />
      </div>
    </header>
    <main id="main" tabIndex={-1}>
      {tool === "discover" && <DiscoveryHero />}
      <Card id={tool === "discover" ? "scheme-search" : undefined} className={tool === "discover" ? "panel search-workspace" : "panel catalog-workspace"}>
        {tool === "browse" && errors.browse && <Alert>
          <CircleAlert size={19} aria-hidden="true" />
          <div>
            <p>The scheme finder couldn’t load this information. Please try again.</p>
            <Button type="button" className="catalog-retry" onClick={() => {
              setErrors((previous) => ({ ...previous, browse: false }));
              setCatalogAttempt((attempt) => attempt + 1);
            }}>Retry catalog</Button>
          </div>
        </Alert>}
        {tool === "discover" && <AssistantRuntimeProvider runtime={runtime}><DiscoveryForm
          onBrowseCatalog={openCatalog}
          progress={<SearchProgress steps={steps} phase={pending === "discover" ? "searching" : revealingAnswer ? "revealing" : errors.discover ? "failed" : !answer ? "idle" : hasPolicyMatches ? "complete" : "no-match"} />}
          busy={searchBusy}
          chatOpen={chatOpen}
          onEditSearch={() => {
            document.getElementById("question")?.focus();
          }}
          matches={check}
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
            <div className="question-editor">
            <label htmlFor="question">What are you looking for?</label>
            <div className="question-field">
              <Textarea id="question" name="question" autoComplete="off"
                aria-describedby={questionError ? "question-error question-hint" : "question-hint"} aria-invalid={Boolean(questionError)}
                placeholder="For example, what scholarships are available for undergraduate students?" value={question}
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
                <Button variant="primary" type="submit" className="search-submit" disabled={searchBusy}>
                  {pending === "discover"
                    ? <>Searching <LoaderCircle className="search-spinner" size={17} aria-hidden="true" /></>
                    : <>Find schemes <Search size={17} aria-hidden="true" /></>}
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
              }}>{example} <ArrowUpRight size={14} aria-hidden="true" /></Button>)}
            </div>}
            <a className="search-guide-link" href="#search-workflow">How search works <ArrowUpRight size={15} aria-hidden="true" /></a>
            </div>
            <DistrictPicker value={district} disabled={pending === "discover"} onChange={setDistrict} />
          </div>}
          answer={pending === "discover" ? null : errors.discover ? <Alert className="chat-search-error">
            <div>
              <strong>Schemes couldn’t load</strong>
              <p>Try this search again. Your question and selections are still here.</p>
              <Button id="retry-search" type="button" onClick={() => {
                if (lastDiscoveryRequest.current) void submitDiscovery(lastDiscoveryRequest.current);
              }}>Retry search</Button>
            </div>
          </Alert> : !answer ? null : !hasPolicyMatches ? <ChatBubble>
            <div className="assistant-heading">
              <span className="assistant-emblem" aria-hidden="true"><BookOpen size={19} /></span>
              <h2>Search assistant</h2>
            </div>
            <p className="chat-text">{answer.answer}</p>
          </ChatBubble> : <>
            <Message><MessageContent><Bubble>
            <BubbleContent render={<section />} className="chat-reply" aria-labelledby="answer-heading">
              <div className="assistant-heading">
                <span className="assistant-emblem" aria-hidden="true">
                  {answer.mode === "generated" ? <Sparkles size={19} /> : <BookOpen size={19} />}
                </span>
                <h2 id="answer-heading" tabIndex={-1}>{answerLabels[answer.mode]}</h2>
              </div>
              <dl className="answer-search-methods">
                <div><dt>Policy search</dt><dd>{searchLabels[answer.search_mode]}</dd></div>
                <div><dt>Web search</dt><dd>{webSearchLabels[answer.web_search ?? "skipped"]}</dd></div>
              </dl>
              {answer.mode === "generated"
                ? <RevealingPolicyPoints key={submittedSearch?.id} text={answer.answer} onComplete={finishAnswerReveal} />
                : <p className="chat-text">{answer.answer}</p>}
              {answer.citations.length > 0 && <div className="answer-sources">
                <h3>Policy sources</h3>
                <ul className="policy-links" aria-label="Answer sources">
                  {answer.citations.map((item) => <li key={item.id}>
                    <a href={item.page ? item.url.split("#")[0] + "#page=" + item.page : item.url}>
                      {item.title}{item.source === "web" ? " · Web" : null}{item.page ? <> · Page {item.page}</> : null}<ArrowUpRight size={14} aria-hidden="true" />
                    </a>
                  </li>)}
                </ul>
                <details>
                  <summary>Read source excerpts</summary>
                  {answer.citations.map((item) => <Card as="article" className="citation" key={item.id}>
                    <h3>{item.topic}</h3>
                    <p className="hint">{item.title} · {item.version}</p>
                    <p>{item.text}</p>
                  </Card>)}
                </details>
              </div>}
              {followingUp ? <form className="follow-up-composer" onSubmit={(event) => {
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
              }}>Ask a follow-up</Button>}
            </BubbleContent>
            </Bubble></MessageContent></Message>
          </>}
        /></AssistantRuntimeProvider>}
        {tool === "browse" && <>
          <header className="catalog-heading">
            <h1 id="catalog-title" className="tool-title" tabIndex={-1}>Browse all schemes</h1>
            <p>Search the catalog by name or filter by category.</p>
          </header>
          {!schemes && !errors.browse && <div className="search-progress" role="status">
            <p className="search-progress-heading">Loading schemes…</p>
            <div className="search-progress-signal" aria-hidden="true" />
          </div>}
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
          {matchingSchemes?.length === 0 && <div className="empty-results">
            <p role="status">No schemes match your search and category.</p>
            <Button type="button" onClick={() => { setSchemeSearch(""); setCategory(""); }}>Clear filters</Button>
          </div>}
          {!!matchingSchemes?.length && <p className="hint" role="status">{matchingSchemes.length} {matchingSchemes.length === 1 ? "scheme" : "schemes"}</p>}
          <div className="catalog-grid">{matchingSchemes?.map((item) => (
            <Card as="article" className="scheme-card" key={item.id}>
              <p className="policy-category"><BookOpen size={15} aria-hidden="true" />{item.category}</p>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              <div className="source-actions">
                <a className="official-link" href={item.url}>Official guideline · {item.version} <ArrowUpRight size={15} aria-hidden="true" /></a>
                {item.application_url && <a href={item.application_url}>Official application portal</a>}
              </div>
            </Card>
          ))}</div>
          {applicationGuide && <p className="hint"><a href={applicationGuide.url}>How to apply for scholarships on the state portal</a></p>}
          <SchemeDirectories />
        </>}
      </Card>
      <section id="search-workflow" className="search-guide" aria-labelledby="search-guide-heading">
        <header className="search-guide-heading">
          <h2 id="search-guide-heading">How search works</h2>
          <p>Choose a step to see how the finder uses policy documents and web sources.</p>
        </header>
        <SearchFlow answer={answer} report={searchReport} openCatalog={openCatalog} />
        {answer && searchReport && <details className="search-report">
          <summary>Latest search details</summary>
          <dl>
            <div><dt>Input used</dt><dd>{inputLabels[searchReport.input_mode]}</dd></div>
            <div><dt>Policy search</dt><dd>{searchLabels[answer.search_mode]}</dd></div>
            <div><dt>Web search</dt><dd>{webSearchLabels[answer.web_search ?? "skipped"]}</dd></div>
            <div><dt>Passages found</dt><dd>{searchReport.passage_count}</dd></div>
            <div><dt>Answer</dt><dd>{answerLabels[answer.mode]}</dd></div>
          </dl>
          {!!searchReport.failures?.length && <ul className="search-failure-notes" aria-label="Search fallbacks">
            {searchReport.failures.map((failure) => <li key={failure.stage}>{failureLabel(failure)}</li>)}
          </ul>}
        </details>}
      </section>
    </main>
    <footer className="site-footer">
      <div className="footer-inner">
        <div>
          <strong>Odisha Scheme Finder</strong>
          <p>Independent guide to Odisha government schemes. Verify eligibility and dates with the official source.</p>
        </div>
        <a href="#search-workflow">How search works</a>
      </div>
    </footer>
  </>;
}
