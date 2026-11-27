import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, ChevronDown, ExternalLink, Search } from "lucide-react";
import { Button, Card } from "./ui";
import { SchemeDirectories } from "./scheme-directories";

const groups = [
  ["student", "Student"],
  ["farmer", "Small or marginal farmer"],
  ["landless", "Landless agricultural household"],
  ["older_adult", "Older adult"],
  ["widow", "Widow"],
  ["disability", "Person with a disability"],
  ["women", "Woman"],
  ["construction_worker", "Construction worker or family member"],
  ["other", "Other"],
] as const;

const supportOptions = [
  ["girls_technical", "Technical training for girls"],
  ["maternity", "Pregnancy or breastfeeding support"],
  ["self_help_group", "Women’s self-help group loans"],
  ["students_with_disabilities", "Education for students with disabilities"],
  ["students_without_parental_support", "Education without parental support"],
  ["st_sc_student", "Scholarships for ST or SC students"],
  ["education_loan", "Education loan support"],
  ["health", "Health coverage"],
  ["food", "Food assistance"],
  ["rural_housing", "Rural housing"],
  ["construction_worker_housing", "Rural housing for construction workers"],
  ["agri_enterprise", "Starting an agricultural business"],
] as const;

const studentQuestions = [
  ["first_year", "Are you in the year you joined your degree?"],
  ["recognized_degree", "Are you pursuing a regular degree at a recognized institution?"],
  ["qualifying_class_xii", "Did you complete Class XII or equivalent at a qualifying institution?"],
];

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

function RangeField({ name, label, bands, max, step }: {
  name: string;
  label: string;
  bands: [string, string][];
  max: number;
  step: number | "any";
}) {
  const [band, setBand] = useState("");
  return <div className="range-field">
    <label htmlFor={name}>{label}</label>
    <select id={name} name={name} value={band} onChange={(event) => setBand(event.target.value)}>
      <option value="">Skip this question</option>
      {bands.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      <option value="exact">Enter an exact value</option>
    </select>
    {band === "exact" && <label className="exact-value">Exact {label.toLowerCase()} <span className="required-mark" aria-hidden="true">*</span>
      <input name={`${name}_exact`} type="number" min={0} max={max} step={step} required />
    </label>}
  </div>;
}

function ProfileSection({ title, summary, children }: { title: string; summary?: string; children: ReactNode }) {
  return <details className="profile-section">
    <summary>
      <span>{title}</span>
      {summary && <span className="profile-section-summary">{summary}</span>}
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className="profile-section-content">{children}</div>
  </details>;
}

function ProfileSelect({ label, options, required = false }: { label: string; options: string[]; required?: boolean }) {
  return <label>{label}{required && <> <span className="required-mark" aria-hidden="true">*</span></>}
    <select defaultValue="" required={required}>
      <option value="" disabled={required}>{required ? "Select an option" : "Optional"}</option>
      {options.map((option) => <option key={option}>{option}</option>)}
    </select>
  </label>;
}

export function DiscoveryForm({ busy, pending, hasQuestion, questionInput, progress, answer, matches, onSubmit, onEdit }: {
  busy: boolean;
  pending: boolean;
  hasQuestion: boolean;
  questionInput: ReactNode;
  progress: ReactNode;
  answer: ReactNode;
  matches?: SchemeMatch[];
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEdit: () => void;
}) {
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [groupError, setGroupError] = useState(false);
  const [selectedSupport, setSelectedSupport] = useState<string[]>([]);
  const [age, setAge] = useState("");
  const [useProfile, setUseProfile] = useState(false);
  const relevantMatches = matches?.filter((match) => match.relevant) ?? [];
  const student = selectedGroups.includes("student");
  const disability = selectedGroups.includes("disability");
  const pension = (age !== "" && Number(age) >= 60)
    || selectedGroups.some((group) => ["older_adult", "widow", "disability"].includes(group));
  const supportSummary = selectedSupport.length === 1
    ? supportOptions.find(([value]) => value === selectedSupport[0])?.[1]
    : selectedSupport.length > 1 ? `${selectedSupport.length} selected` : "Optional";
  return <>
    <div className="tool-heading">
      <span className="tool-icon"><Search size={22} aria-hidden="true" /></span>
      <div>
        <h1 id="discover-heading" className="tool-title" tabIndex={-1}>Discover schemes</h1>
        <p className="section-intro">Ask a question, add your profile, or use both to find relevant schemes.</p>
      </div>
    </div>
    <form className="discovery-form" onSubmit={(event) => {
      if (useProfile && selectedGroups.length === 0) {
        event.preventDefault();
        setGroupError(true);
        const firstChoice = event.currentTarget.querySelector<HTMLInputElement>('input[name="groups"]');
        firstChoice?.focus();
        return;
      }
      onSubmit(event);
    }} onChange={onEdit} onInvalidCapture={(event) => {
      const section = event.target instanceof HTMLElement ? event.target.closest("details") : null;
      if (section) section.open = true;
    }}>
      {questionInput}
      <div className="profile-toggle choices">
        <label><input type="checkbox" checked={useProfile} disabled={pending} onChange={(event) => {
          setUseProfile(event.target.checked);
          setSelectedGroups([]);
          setGroupError(false);
          setSelectedSupport([]);
          setAge("");
        }} /> Use my profile</label>
      </div>
      {useProfile && <fieldset className="profile-fields" disabled={pending}>
        <legend className="visually-hidden">Your profile</legend>
        <p className="hint">We use a summary of your answers to search with AI. Age, income, and marks are shared as ranges. <span className="required-mark">*</span> Required.</p>
        <fieldset className="choice-card">
          <legend>Are you a permanent resident of Odisha? <span className="required-mark" aria-hidden="true">*</span></legend>
          <div className="choices">
            <label><input type="radio" name="odisha_resident" value="yes" required /> Yes</label>
            <label><input type="radio" name="odisha_resident" value="no" required /> No</label>
          </div>
        </fieldset>
        <fieldset className="choice-card">
          <legend>About you and your household</legend>
          <p className="hint profile-hint">Your age helps surface pension schemes. All other answers in this section stay in your browser.</p>
          <div className="student-grid">
            <label>Age in years <span className="required-mark" aria-hidden="true">*</span>
              <input name="age" type="number" min={0} max={130} step={1} required value={age} onChange={(event) => setAge(event.target.value)} />
            </label>
            <ProfileSelect label="Gender" required options={["Woman", "Man", "Transgender", "Non-binary", "Another identity", "Prefer not to say"]} />
            <ProfileSelect label="Social category" required options={["General", "OBC", "EWS", "SC", "ST", "Other", "Prefer not to say"]} />
          </div>
        </fieldset>
        <fieldset className="choice-card" aria-describedby={groupError ? "profile-groups-error" : "profile-groups-hint"}>
          <legend>Which of these describe you? <span className="required-mark" aria-hidden="true">*</span></legend>
          <p id="profile-groups-hint" className="hint profile-hint">Select at least one option. You can choose more than one.</p>
          {groupError && <p id="profile-groups-error" className="hint profile-hint profile-error" role="alert">Choose at least one option, or select Other.</p>}
          <div className="choices profile-options">
            {groups.map(([value, label]) => <label key={value}>
              <input type="checkbox" name="groups" value={value} onChange={(event) => {
                const checked = event.target.checked;
                setSelectedGroups((current) => checked ? [...current, value] : current.filter((group) => group !== value));
                if (checked) setGroupError(false);
              }} />
              {label}
            </label>)}
          </div>
          {selectedGroups.includes("other") && <p className="hint">You can describe your circumstances in the question box above.</p>}
        </fieldset>
        <ProfileSection title="What support are you looking for?" summary={supportSummary}>
          <p className="hint profile-hint">Choose any topics that apply.</p>
          <div className="choices profile-options">
            {supportOptions.map(([value, label]) => <label key={value}>
              <input type="checkbox" name="support_options" value={value} onChange={(event) => {
                const checked = event.target.checked;
                setSelectedSupport((current) => checked ? [...current, value] : current.filter((item) => item !== value));
              }} />{label}
            </label>)}
          </div>
        </ProfileSection>
        <ProfileSection title="More household details" summary="Optional">
          <div className="student-grid">
            <ProfileSelect label="Religion" options={["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other", "No religion", "Prefer not to say"]} />
            <label>People in your household <span className="hint">(optional)</span>
              <input type="number" min={1} step={1} />
            </label>
            <ProfileSelect label="Role in your household" options={["Head of household", "Parent or guardian", "Other household member", "Prefer not to say"]} />
            <ProfileSelect label="Preferred language" options={["Odia", "English", "Hindi", "Other", "Prefer not to say"]} />
          </div>
        </ProfileSection>
        {student && <ProfileSection title="Student details" summary="Optional">
          <p className="hint profile-hint">These answers help check the published UG Merit criteria.</p>
          <div className="student-grid">
            <RangeField name="annual_income" label="Annual parental income (₹)" max={Number.MAX_SAFE_INTEGER} step={1} bands={[
              ["under_1", "Below ₹1 lakh"], ["1_to_5", "₹1 lakh to ₹5 lakh"],
              ["over_5_to_6", "Above ₹5 lakh up to ₹6 lakh"], ["over_6", "Above ₹6 lakh"],
            ]} />
            <RangeField name="marks" label="Qualifying exam marks (%)" max={100} step="any" bands={[
              ["under_60", "Below 60%"], ["60_to_75", "60% to below 75%"], ["75_and_above", "75% to 100%"],
            ]} />
            {studentQuestions.map(([name, question]) => <label key={name}>{question}
              <select name={name} defaultValue="">
                <option value="">Skip this question</option><option value="yes">Yes</option><option value="no">No</option>
              </select>
            </label>)}
          </div>
        </ProfileSection>}
        {pension && <ProfileSection title="Pension and disability details" summary="Optional">
          <p className="hint profile-hint">These answers help point you to what to verify in the official guidelines.</p>
          <div className="student-grid">
            <label>Do you already receive a government pension?
              <select name="receives_pension" defaultValue="">
                <option value="">Skip this question</option><option value="yes">Yes</option><option value="no">No</option>
              </select>
            </label>
            {disability && <label>Do you have a disability certificate?
              <select name="disability_certificate" defaultValue="">
                <option value="">Skip this question</option><option value="yes">Yes</option><option value="no">No</option>
              </select>
            </label>}
          </div>
        </ProfileSection>}
      </fieldset>}
      <div className="discovery-submit">
        <Button variant="primary" type="submit" disabled={busy || (!useProfile && !hasQuestion)}>Search schemes <ArrowRight size={17} aria-hidden="true" /></Button>
      </div>
    </form>
    {progress}
    <div aria-live="polite">
      {answer}
      {matches && <section className="result discovery-results">
        <div className="results-heading">
          <h3>Relevant schemes</h3>
          <span className="result-count">{relevantMatches.length} {relevantMatches.length === 1 ? "match" : "matches"}</span>
        </div>
        {relevantMatches.length === 0 && <p className="empty-results">No relevant schemes were found. Try changing your question or support options.</p>}
        {relevantMatches.length > 0 && <p className="hint">Check the official rules before applying.</p>}
        <div className="catalog-grid">{relevantMatches.map((match) => {
          const [label, tone] = labels[match.status];
          return <Card as="article" className="scheme-card" key={match.id}>
            <h4>{match.title}</h4>
            <p>{match.description}</p>
            <div className="match-meta"><span>{match.category}</span><strong className={`status-label status-label--${tone}`}>{label}</strong></div>
            {match.match_reasons.length > 0 && <div className="match-explanation">
              <strong>Why this appeared</strong>
              <ul>{match.match_reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>}
            {match.reason !== match.description && <p className="hint">{match.reason}</p>}
            <p className="hint"><strong>Policy version</strong> {match.version}</p>
            <div className="source-actions match-actions">
              <a className="official-link" href={match.url}>Official guidelines <ExternalLink size={15} aria-hidden="true" /></a>
              {match.application_url && <a href={match.application_url}>Application portal</a>}
            </div>
            {match.findings.length > 0 && <details>
              <summary>See checked criteria</summary>
              <ul className="findings">{match.findings.map((finding) => <li key={finding.label}>
                <strong>{finding.passed === null ? "Unanswered" : finding.passed ? "Met" : "Unmet"}</strong>
                <span>{finding.label} (<a href={finding.citation.url}>source</a>)</span>
              </li>)}</ul>
            </details>}
          </Card>;
        })}</div>
        <SchemeDirectories />
      </section>}
    </div>
  </>;
}
