import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Accessibility, CalendarDays, GraduationCap, HandHeart, MapPin, Plus, RotateCcw, UserRound, UsersRound, X, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "./ui";

export type RefinementProfile = Partial<{
  gender: string;
  social_category: string;
  groups: string[];
  support_options: string[];
  age: number;
  odisha_resident: boolean;
  annual_income: number | string;
  marks: number | string;
  first_year: boolean;
  recognized_degree: boolean;
  qualifying_class_xii: boolean;
  receives_pension: boolean;
  disability_certificate: boolean;
}>;

type Field = keyof RefinementProfile;
type Reply = string | boolean;
type Question = {
  prompt: string;
  choices?: readonly (readonly [Reply, string])[];
  number?: { label: string; max: number; step: number | "any" };
  multiple?: boolean;
};

const yesNo = [[true, "Yes"], [false, "No"]] as const;
const questions: Record<Field, Question> = {
  gender: {
    prompt: "What gender should I use to find relevant schemes?",
    choices: [["woman", "Woman"], ["man", "Man"], ["transgender", "Transgender"],
      ["non_binary", "Non-binary"], ["other", "Another identity"]],
  },
  social_category: {
    prompt: "Which social category should I use?",
    choices: [["general", "General"], ["obc", "OBC"], ["ews", "EWS"], ["sc", "SC"], ["st", "ST"], ["other", "Other"]],
  },
  groups: {
    prompt: "Which circumstances apply to you? Choose any that fit.",
    multiple: true,
    choices: [["student", "Student"], ["farmer", "Small or marginal farmer"], ["landless", "Landless agricultural household"],
      ["older_adult", "Older adult"], ["widow", "Widow"], ["disability", "Person with a disability"], ["women", "Woman"],
      ["construction_worker", "Construction worker or family member"], ["other", "Other"]],
  },
  support_options: {
    prompt: "What support are you looking for? Choose any that fit.",
    multiple: true,
    choices: [["girls_technical", "Technical training for girls"], ["maternity", "Pregnancy or breastfeeding support"],
      ["self_help_group", "Women's self-help group loans"], ["students_with_disabilities", "Education for students with disabilities"],
      ["students_without_parental_support", "Education without parental support"], ["st_sc_student", "Scholarships for ST or SC students"],
      ["education_loan", "Education loan support"], ["health", "Health coverage"], ["food", "Food assistance"],
      ["rural_housing", "Rural housing"], ["construction_worker_housing", "Rural housing for construction workers"],
      ["agri_enterprise", "Starting an agricultural business"]],
  },
  age: { prompt: "How old are you?", number: { label: "Age in years", max: 130, step: 1 } },
  odisha_resident: { prompt: "Are you a permanent resident of Odisha?", choices: yesNo },
  annual_income: {
    prompt: "What is your annual parental income?",
    choices: [["under_1", "Below ₹1 lakh"], ["1_to_5", "₹1 lakh to ₹5 lakh"],
      ["over_5_to_6", "Above ₹5 lakh up to ₹6 lakh"], ["over_6", "Above ₹6 lakh"]],
    number: { label: "Annual parental income in rupees", max: Number.MAX_SAFE_INTEGER, step: 1 },
  },
  marks: {
    prompt: "What were your qualifying exam marks?",
    choices: [["under_60", "Below 60%"], ["60_to_75", "60% to below 75%"], ["75_and_above", "75% to 100%"]],
    number: { label: "Marks as a percentage", max: 100, step: "any" },
  },
  first_year: { prompt: "Are you in the year you joined your degree?", choices: yesNo },
  recognized_degree: { prompt: "Are you pursuing a regular degree at a recognized institution?", choices: yesNo },
  qualifying_class_xii: { prompt: "Did you complete Class XII or equivalent at a qualifying institution?", choices: yesNo },
  receives_pension: { prompt: "Do you already receive a government pension?", choices: yesNo },
  disability_certificate: { prompt: "Do you have a disability certificate?", choices: yesNo },
};

const studentSteps = ["annual_income", "marks", "first_year", "recognized_degree", "qualifying_class_xii"] as const;

function profileTopics(profile: RefinementProfile) {
  const isStudent = profile.groups?.includes("student");
  const hasDisability = profile.groups?.includes("disability");
  const pensionApplies = hasDisability || (profile.age ?? -1) >= 60
    || profile.groups?.some((group) => group === "older_adult" || group === "widow");
  return { isStudent, hasDisability, pensionApplies };
}

export function searchDetails(profile: RefinementProfile) {
  const { isStudent, hasDisability, pensionApplies } = profileTopics(profile);
  const details = { ...profile };
  if (!isStudent) for (const key of studentSteps) delete details[key];
  if (!pensionApplies) delete details.receives_pension;
  if (!hasDisability) delete details.disability_certificate;
  return Object.values(details).some((value) => value !== undefined) ? details : null;
}

export function RefinementChat({ busy, profile, setProfile }: {
  busy: boolean;
  profile: RefinementProfile;
  setProfile: React.Dispatch<React.SetStateAction<RefinementProfile>>;
}) {
  const [expanded, setExpanded] = useState(false);
  const reducedMotion = useReducedMotion();
  const [field, setField] = useState<Field>();
  const [exact, setExact] = useState(false);
  const [placement, setPlacement] = useState({ above: false, height: 320, offset: 0 });
  const container = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusOptions = useRef(false);
  const panelId = useId();
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topicButtons = useRef<Partial<Record<Field, HTMLButtonElement>>>({});
  const visible = expanded && !busy;
  const step = field ? questions[field] : undefined;
  const currentValue = field ? profile[field] : undefined;
  const topic = studentSteps.some((item) => item === field) ? "annual_income"
    : field === "disability_certificate" ? "receives_pension" : field;
  const { isStudent, hasDisability, pensionApplies } = profileTopics(profile);
  const searchProfile = searchDetails(profile) ?? {};
  const detailCount = Object.values(searchProfile).filter((value) => value !== undefined).length;
  const hasDetails = detailCount > 0;
  const menu: [Field, string, LucideIcon][] = [
    ["gender", "Gender", UserRound], ["social_category", "Social category", UsersRound],
    ["groups", "My circumstances", Accessibility], ["support_options", "Type of support", HandHeart],
    ["age", "Age", CalendarDays], ["odisha_resident", "Odisha residency", MapPin],
  ];
  if (isStudent) menu.push(["annual_income", "Student details", GraduationCap]);
  if (pensionApplies) menu.push(["receives_pension", "Pension and disability", Accessibility]);

  useLayoutEffect(() => {
    if (!visible || !topic) return;
    function positionPanel() {
      const button = topic ? topicButtons.current[topic] : undefined;
      const toolbar = container.current?.parentElement;
      if (!button || !toolbar) return;
      const anchor = button.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const above = anchor.top - top > bottom - anchor.bottom;
      const height = Math.max(0, (above ? anchor.top - top : bottom - anchor.bottom) - 8);
      const offset = above ? bar.bottom - anchor.top : anchor.bottom - bar.top;
      setPlacement({ above, height, offset });
    }
    positionPanel();
    window.addEventListener("resize", positionPanel);
    window.addEventListener("scroll", positionPanel, true);
    window.visualViewport?.addEventListener("resize", positionPanel);
    window.visualViewport?.addEventListener("scroll", positionPanel);
    return () => {
      window.removeEventListener("resize", positionPanel);
      window.removeEventListener("scroll", positionPanel, true);
      window.visualViewport?.removeEventListener("resize", positionPanel);
      window.visualViewport?.removeEventListener("scroll", positionPanel);
    };
  }, [visible, topic]);

  useEffect(() => {
    if (visible && field && focusOptions.current) {
      (exact ? input.current : prompt.current)?.focus({ preventScroll: true });
    }
  }, [visible, field, exact]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  function ask(next?: Field) {
    const existing = next ? profile[next] : undefined;
    setExact(next === "age" || typeof existing === "number");
    setField(next);
  }

  function save(value?: Reply | number) {
    if (!field) return;
    setProfile((current) => ({ ...current, [field]: value }));
    const index = studentSteps.findIndex((item) => item === field);
    const next = index >= 0 ? studentSteps[index + 1] : field === "receives_pension" && hasDisability ? "disability_certificate" : undefined;
    if (next) ask(next);
    else returnToTopics();
  }

  function returnToTopics() {
    ask();
    if (topic && (focusOptions.current || document.activeElement?.closest(".refinement-panel"))) {
      topicButtons.current[topic]?.focus({ preventScroll: true });
    }
  }

  function close() {
    clearTimeout(closeTimer.current);
    setExpanded(false);
    ask();
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  function submitNumber() {
    const fieldInput = input.current;
    if (fieldInput?.reportValidity() && Number.isFinite(fieldInput.valueAsNumber)) save(fieldInput.valueAsNumber);
  }

  return <section ref={container} className="refinement-chat" aria-label="Add search details"
    onPointerEnter={(event) => {
      if (event.pointerType === "mouse") clearTimeout(closeTimer.current);
    }}
    onPointerLeave={(event) => {
      if (event.pointerType !== "mouse" || document.activeElement === input.current) return;
      closeTimer.current = setTimeout(() => {
        if (focusOptions.current && document.activeElement?.closest(".refinement-panel")) return;
        ask();
      }, 250);
    }}
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) {
        ask();
      }
    }}
    onKeyDown={(event) => {
    if (event.key === "Escape" && visible) {
      event.preventDefault();
      if (field) returnToTopics();
      else close();
    }
  }}>
    {!expanded ? <Button ref={trigger} className="refinement-trigger" type="button" data-selected={hasDetails} disabled={busy}
      onClick={(event) => {
        setExpanded(true);
        if (event.detail === 0) requestAnimationFrame(() => topicButtons.current.gender?.focus({ preventScroll: true }));
      }}>
        <Plus size={16} aria-hidden="true" />
        Add details
        {hasDetails && <span className="refinement-count">{detailCount} selected</span>}
      </Button> : <>
          {menu.map(([key, label, Icon]) => {
            const saved = profile[key];
            const summary = Array.isArray(saved) ? `${saved.length} selected` : typeof saved === "number" ? String(saved)
              : questions[key].choices?.find(([value]) => value === saved)?.[1];
            const configured = key === "annual_income" ? studentSteps.some((item) => searchProfile[item] !== undefined)
              : key === "receives_pension" ? saved !== undefined || searchProfile.disability_certificate !== undefined
              : saved !== undefined;
            return <Button key={key} type="button" className="refinement-icon" disabled={busy}
              data-selected={configured} aria-label={label} title={configured ? `${label} · ${summary ?? "Selected"}` : label}
              aria-expanded={visible && topic === key} aria-controls={visible && topic === key ? panelId : undefined}
              ref={(button) => { topicButtons.current[key] = button ?? undefined; }}
              onPointerEnter={(event) => {
                if (event.pointerType !== "mouse" || busy) return;
                clearTimeout(closeTimer.current);
                if (topic === key) return;
                focusOptions.current = false;
                ask(key);
              }}
              onClick={() => {
                focusOptions.current = true;
                if (topic === key) (exact ? input.current : prompt.current)?.focus({ preventScroll: true });
                else ask(key);
              }}>
              <Icon size={18} aria-hidden="true" />
            </Button>;
          })}
          {hasDetails && <Button type="button" className="refinement-icon" aria-label="Clear details" title="Clear details" disabled={busy}
            onPointerEnter={() => ask()} onClick={() => {
              setProfile({});
              ask();
              topicButtons.current.gender?.focus({ preventScroll: true });
            }}><RotateCcw size={17} aria-hidden="true" /></Button>}
          <Button type="button" className="refinement-icon" aria-label="Hide details" title="Hide details"
            onPointerEnter={() => ask()} onClick={close}><X size={17} aria-hidden="true" /></Button>
      </>}
      {visible && step && <motion.div id={panelId} className="refinement-panel" aria-label="Refinement options"
        style={{ [placement.above ? "bottom" : "top"]: placement.offset, maxHeight: placement.height }}
        initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: .18 }}>
        <div className="refinement-choices">
        <h2 tabIndex={-1} ref={prompt}>{step.prompt}</h2>
        {step && !exact && <div className="chat-options">
          {step.choices?.map(([value, label]) => {
            const choice = String(value);
            const pressed = Array.isArray(currentValue) ? currentValue.includes(choice) : currentValue === value;
            return <Button type="button" key={choice} aria-pressed={pressed} onClick={() => {
              if (step.multiple && field) {
                setProfile((current) => {
                  const saved = current[field];
                  const items = Array.isArray(saved) ? saved : [];
                  const next = items.includes(choice) ? items.filter((item) => item !== choice) : [...items, choice];
                  return { ...current, [field]: next.length ? next : undefined };
                });
              } else save(value);
            }}>{label}</Button>;
          })}
          {step.number && <Button type="button" onClick={() => setExact(true)}>Enter an exact value</Button>}
        </div>}
        {step?.number && exact && <div key={field} className="chat-number">
          <label>{step.number.label}
            <input ref={input} name={field} autoComplete="off" type="number" min={0} max={step.number.max} step={step.number.step}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submitNumber();
                }
              }}
              defaultValue={field && typeof profile[field] === "number" ? Number(profile[field]) : undefined} />
          </label>
          <Button type="button" variant="primary" onClick={submitNumber}>Save value</Button>
        </div>}
        <div className="chat-options chat-refinement-actions">
            <Button type="button" variant="ghost" onClick={() => save()}>Skip</Button>
        </div>
        </div>
      </motion.div>}
  </section>;
}
