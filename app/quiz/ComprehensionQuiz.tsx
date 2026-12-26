"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useParentAuth } from "../../components/ParentAuthProvider";

const COMP_SESSION_KEY = "11plus_comp_active_session_v1";
const COMP_HISTORY_KEY = "11plus_comp_recent_passages_v1";
const MAX_RECENT_PASSAGES = 25;

interface GlossaryItem {
  term: string;
  definition: string;
}

interface ComprehensionQuestion {
  id: string;
  challenge: number;
  question_number: number;
  type: "mcq" | "true_false" | "find_and_copy" | "short_answer";
  prompt: string;
  marks: number;
  options: string[];
  correct_option: string;
  statements: { text: string; answer: boolean }[];
  acceptable_answers: string[];
  model_answer: string;
}

interface OnTheFlyPassage {
  title: string;
  genre: string;
  author_or_source: string | null;
  passage: string;
  glossary: GlossaryItem[];
  questions: ComprehensionQuestion[];
  total_marks: number;
}

interface QuestionGradeResult {
  awarded_marks: number;
  max_marks: number;
  feedback: string;
}

interface SavedCompSession {
  activePassage: OnTheFlyPassage;
  userAnswers: Record<string, unknown>;
  gradeResults: Record<string, QuestionGradeResult> | null;
  finalScore: { awarded: number; max: number } | null;
  scoreSaved: boolean;
}

interface IncompleteItem {
  question: ComprehensionQuestion;
  label: string;
}

function getIncompleteQuestions(
  questions: ComprehensionQuestion[],
  userAnswers: Record<string, unknown>
): IncompleteItem[] {
  const missing: IncompleteItem[] = [];

  for (const q of questions) {
    const val = userAnswers[q.id];
    const baseLabel = `C${q.challenge} Q${q.question_number}`;

    if (q.type === "true_false") {
      const arr = Array.isArray(val) ? val : [];
      const answeredRows = q.statements.filter(
        (_, i) => typeof arr[i] === "boolean"
      ).length;
      if (answeredRows < q.statements.length) {
        missing.push({
          question: q,
          label: answeredRows > 0 ? `${baseLabel} (incomplete)` : baseLabel,
        });
      }
    } else if (typeof val !== "string" || val.trim().length === 0) {
      missing.push({ question: q, label: baseLabel });
    }
  }

  return missing;
}

function buildPassageSignature(p: OnTheFlyPassage): string {
  const firstLine = (p.passage || "")
    .replace(/^##\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return firstLine
    ? `${p.title} (${p.genre}) — "${firstLine}"`
    : `${p.title} (${p.genre})`;
}

function readRecentPassages(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(COMP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function recordRecentPassage(p: OnTheFlyPassage) {
  if (typeof window === "undefined" || !p?.title) return;
  try {
    const signature = buildPassageSignature(p);
    const existing = readRecentPassages();
    const merged = Array.from(new Set([...existing, signature])).slice(
      -MAX_RECENT_PASSAGES
    );
    window.localStorage.setItem(COMP_HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

export default function ComprehensionQuiz() {
  const { isParent } = useParentAuth();
  const [activePassage, setActivePassage] = useState<OnTheFlyPassage | null>(
    null
  );
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generator controls
  const [genGenre, setGenGenre] = useState<"fiction" | "non-fiction" | "poetry">(
    "fiction"
  );
  const [genTopic, setGenTopic] = useState("");
  const [generating, setGenerating] = useState(false);

  // Mobile passage toggle
  const [mobileShowPassage, setMobileShowPassage] = useState(true);

  // Quiz answers & grading state
  const [userAnswers, setUserAnswers] = useState<Record<string, unknown>>({});
  const [grading, setGrading] = useState(false);
  const [gradeResults, setGradeResults] = useState<Record<
    string,
    QuestionGradeResult
  > | null>(null);
  const [finalScore, setFinalScore] = useState<{
    awarded: number;
    max: number;
  } | null>(null);
  const [scoreSaved, setScoreSaved] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Confirmation modal before marking
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Restore only an in-progress (unmarked) comprehension if browser refreshed mid-test
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(COMP_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedCompSession;
        if (
          parsed.activePassage?.passage &&
          parsed.activePassage?.questions &&
          !parsed.finalScore
        ) {
          setActivePassage(parsed.activePassage);
          setUserAnswers(parsed.userAnswers || {});
          setGradeResults(parsed.gradeResults || null);
          setFinalScore(null);
          setScoreSaved(Boolean(parsed.scoreSaved));
        } else {
          window.localStorage.removeItem(COMP_SESSION_KEY);
        }
      }
    } catch {
      window.localStorage.removeItem(COMP_SESSION_KEY);
    } finally {
      setHydrated(true);
    }
  }, []);

  // Keep only unfinished on-the-fly sessions safe in localStorage during the test
  useEffect(() => {
    if (!hydrated) return;
    if (!activePassage || finalScore) {
      window.localStorage.removeItem(COMP_SESSION_KEY);
      return;
    }

    const snapshot: SavedCompSession = {
      activePassage,
      userAnswers,
      gradeResults,
      finalScore,
      scoreSaved,
    };

    try {
      window.localStorage.setItem(COMP_SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore quota issues
    }
  }, [hydrated, activePassage, userAnswers, gradeResults, finalScore, scoreSaved]);

  // Allow Escape to close the confirmation pop-up
  useEffect(() => {
    if (!showSubmitConfirm) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setShowSubmitConfirm(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSubmitConfirm]);

  function clearCurrentSession() {
    window.localStorage.removeItem(COMP_SESSION_KEY);
    setActivePassage(null);
    setUserAnswers({});
    setGradeResults(null);
    setFinalScore(null);
    setScoreSaved(false);
    setSaveMessage(null);
    setShowSubmitConfirm(false);
  }

  async function handleGenerateOnTheFly(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setError(null);

    try {
      const res = await fetch("/api/generate-comprehension", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          genre: genGenre,
          topic: genTopic,
          avoidPassages: readRecentPassages(),
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate comprehension.");
      }

      const nextPassage = data.item as OnTheFlyPassage;
      recordRecentPassage(nextPassage);

      setUserAnswers({});
      setGradeResults(null);
      setFinalScore(null);
      setScoreSaved(false);
      setSaveMessage(null);
      setShowSubmitConfirm(false);
      setMobileShowPassage(true);
      setActivePassage(nextPassage);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error generating comprehension."
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleGenerateFromSampleFile(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file) return;

    setGenerating(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (genTopic.trim()) {
        formData.append("topic", genTopic.trim());
      }
      formData.append("avoidPassages", JSON.stringify(readRecentPassages()));
      formData.append(
        "requestId",
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );

      const res = await fetch("/api/generate-comprehension", {
        method: "POST",
        cache: "no-store",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate from sample file.");
      }

      const nextPassage = data.item as OnTheFlyPassage;
      recordRecentPassage(nextPassage);

      setUserAnswers({});
      setGradeResults(null);
      setFinalScore(null);
      setScoreSaved(false);
      setSaveMessage(null);
      setShowSubmitConfirm(false);
      setMobileShowPassage(true);
      setActivePassage(nextPassage);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error processing sample file."
      );
    } finally {
      setGenerating(false);
      e.target.value = "";
    }
  }

  function setTextAnswer(qId: string, val: string) {
    setUserAnswers((prev) => ({ ...prev, [qId]: val }));
  }

  function setTrueFalseAnswer(
    qId: string,
    rowIdx: number,
    val: boolean,
    totalRows: number
  ) {
    setUserAnswers((prev) => {
      const existing = Array.isArray(prev[qId])
        ? [...(prev[qId] as (boolean | null)[])]
        : Array(totalRows).fill(null);
      existing[rowIdx] = val;
      return { ...prev, [qId]: existing };
    });
  }

  function handleFormKeyDown(e: React.KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter") return;
    const target = e.target;
    if (
      target instanceof HTMLInputElement &&
      target.type !== "submit" &&
      target.type !== "button"
    ) {
      e.preventDefault();
    }
  }

  function handleRequestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activePassage || grading || gradeResults) return;
    setShowSubmitConfirm(true);
  }

  function handleGoToFirstIncomplete() {
    setShowSubmitConfirm(false);
    if (!activePassage) return;

    const incomplete = getIncompleteQuestions(
      activePassage.questions,
      userAnswers
    );
    if (incomplete.length === 0) return;

    setMobileShowPassage(false);
    const targetId = `question_${incomplete[0].question.id}`;
    window.setTimeout(() => {
      document
        .getElementById(targetId)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 50);
  }

  async function executeSubmitQuiz() {
    if (!activePassage || grading || gradeResults) return;

    setShowSubmitConfirm(false);
    setGrading(true);
    setError(null);

    try {
      const res = await fetch("/api/grade-comprehension", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passage: activePassage.passage,
          questions: activePassage.questions,
          userAnswers,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to grade answers.");

      setGradeResults(data.results);
      setFinalScore({ awarded: data.totalAwarded, max: data.totalMax });
      recordRecentPassage(activePassage);

      // Save ONLY the score to quiz_sessions (never storing the passage or questions)
      if (data.totalMax > 0 && !scoreSaved) {
        const { error: saveErr } = await supabase.from("quiz_sessions").insert({
          subject: "comprehension",
          score: data.totalAwarded,
          total_questions: data.totalMax,
        });

        if (saveErr) {
          setSaveMessage(
            `Marked! (Could not save score to history: ${saveErr.message})`
          );
        } else {
          setScoreSaved(true);
          setSaveMessage("✓ Score saved to your Comprehension Progress Tracker");
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Grading failed.");
    } finally {
      setGrading(false);
    }
  }

  if (!hydrated) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-600">
        Loading comprehension workspace...
      </div>
    );
  }

  const incompleteItems = activePassage
    ? getIncompleteQuestions(activePassage.questions, userAnswers)
    : [];
  const totalQuestions = activePassage ? activePassage.questions.length : 0;
  const completedCount = totalQuestions - incompleteItems.length;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* GENERATOR CARD (Shown when starting or when user wants a new passage) */}
      {!activePassage ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="text-center">
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
              11+ Instant Comprehension Generator
            </span>
            <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
              Generate a Fresh Reading Passage
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {isParent
                ? "Creates a brand-new passage and Challenge 1, 2 & 3 questions on the fly. Only your score is saved!"
                : "Creates a brand-new passage and Challenge 1, 2 & 3 questions on the fly."}
            </p>
          </div>

          <form onSubmit={handleGenerateOnTheFly} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-600">
                1. Choose Passage Type
              </label>
              <div className="mt-2 grid grid-cols-3 gap-2.5">
                {(
                  [
                    { id: "fiction", label: "📖 Fiction" },
                    { id: "non-fiction", label: "🏛️ Non-Fiction" },
                    { id: "poetry", label: "🪶 Poetry" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={generating}
                    onClick={() => setGenGenre(item.id)}
                    className={`rounded-xl py-3 text-sm font-extrabold transition ${
                      genGenre === item.id
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="comp-topic"
                className="block text-xs font-extrabold uppercase tracking-wider text-slate-600"
              >
                2. Topic or Theme (Optional)
              </label>
              <input
                id="comp-topic"
                type="text"
                disabled={generating}
                value={genTopic}
                onChange={(e) => setGenTopic(e.target.value)}
                placeholder="e.g. Roman Britain, A Storm at Sea, Autumn Night..."
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
            </div>

            <button
              type="submit"
              disabled={generating}
              className="w-full rounded-xl bg-indigo-600 py-3.5 text-base font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {generating
                ? "✨ Writing Your Passage & Questions..."
                : "✨ Start Comprehension Quiz"}
            </button>
          </form>

          {/* Optional: Match Style of a Sample Worksheet File (Parent Only) */}
          {isParent && (
            <div className="mt-6 border-t border-slate-100 pt-5 text-center">
              <p className="text-xs font-semibold text-slate-500">
                Want a brand-new comprehension modeled on a specific worksheet file?
              </p>
              <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100">
                <span>📄 Upload Sample File to Match Its Pattern</span>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={handleGenerateFromSampleFile}
                  disabled={generating}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Top Action Bar for Active Comprehension */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold uppercase text-indigo-700">
                {activePassage.genre}
              </span>
              <span className="text-sm font-bold text-slate-800">
                {activePassage.title} ({activePassage.total_marks} marks)
              </span>
            </div>

            <button
              type="button"
              onClick={clearCurrentSession}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
            >
              ✨ Generate Different Passage
            </button>
          </div>

          {/* Final Card (Score Hidden Unless Parent Logged In) */}
          {finalScore && (
            <div className="rounded-3xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 p-6 text-center text-white shadow-lg">
              {isParent ? (
                <>
                  <p className="text-xs font-extrabold uppercase tracking-widest text-white/90">
                    Comprehension Marked!
                  </p>
                  <h2 className="mt-1 text-3xl font-black sm:text-4xl">
                    You scored {finalScore.awarded} / {finalScore.max} marks (
                    {finalScore.max > 0
                      ? Math.round((finalScore.awarded / finalScore.max) * 100)
                      : 0}
                    %)
                  </h2>
                  {saveMessage && (
                    <p className="mt-2 text-xs font-semibold text-white/95">
                      {saveMessage}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs font-extrabold uppercase tracking-widest text-white/90">
                    Practice Complete!
                  </p>
                  <h2 className="mt-1 text-3xl font-black sm:text-4xl">
                    Great work checking your answers!
                  </h2>
                  <p className="mt-2 text-xs font-semibold text-white/95">
                    Scroll down to read the feedback and model answers for each question.
                  </p>
                </>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={clearCurrentSession}
                  className="rounded-xl bg-white px-6 py-3 text-sm font-extrabold text-indigo-700 shadow-sm transition hover:bg-indigo-50"
                >
                  ✨ Generate Next Comprehension
                </button>
                {isParent && (
                  <Link
                    href="/progress"
                    onClick={clearCurrentSession}
                    className="rounded-xl bg-white/20 px-5 py-3 text-sm font-bold text-white backdrop-blur-sm transition hover:bg-white/30"
                  >
                    View Progress 📈
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Mobile Toggle to Read/Hide Passage While Answering */}
          <div className="sticky top-14 z-20 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileShowPassage((prev) => !prev)}
              className="w-full rounded-xl border border-indigo-200 bg-indigo-50/95 px-4 py-2.5 text-sm font-extrabold text-indigo-800 shadow-sm backdrop-blur-sm"
            >
              {mobileShowPassage
                ? "▲ Hide Reading Passage (Jump to Questions)"
                : "📖 Show Reading Passage"}
            </button>
          </div>

          {/* Split-Screen Reader & Questions */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* LEFT COLUMN: Paragraphs / Stanzas */}
            <article
              className={`rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:sticky lg:top-20 lg:col-span-6 lg:max-h-[82vh] lg:overflow-y-auto ${
                mobileShowPassage ? "block" : "hidden lg:block"
              }`}
            >
              <div className="mb-4 border-b border-slate-100 pb-3">
                <h2 className="text-2xl font-extrabold text-slate-900">
                  {activePassage.title}
                </h2>
                {activePassage.author_or_source && (
                  <p className="mt-0.5 text-xs font-medium text-slate-500">
                    {activePassage.author_or_source}
                  </p>
                )}
              </div>

              <div
                className={`space-y-4 text-base leading-relaxed text-slate-800 ${
                  activePassage.genre === "poetry"
                    ? "whitespace-pre-line font-serif"
                    : ""
                }`}
              >
                {activePassage.passage.split(/\n\n+/).map((block, idx) => {
                  const trimmed = block.trim();
                  if (trimmed.startsWith("## ")) {
                    return (
                      <h3
                        key={idx}
                        className="pt-2 text-base font-extrabold text-indigo-900"
                      >
                        {trimmed.replace(/^##\s+/, "")}
                      </h3>
                    );
                  }
                  return <p key={idx}>{trimmed}</p>;
                })}
              </div>

              {Array.isArray(activePassage.glossary) &&
                activePassage.glossary.length > 0 && (
                  <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                    <p className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
                      Word Box
                    </p>
                    <dl className="mt-1.5 space-y-1 text-xs text-slate-700">
                      {activePassage.glossary.map((g, idx) => (
                        <div key={idx}>
                          <dt className="inline font-bold text-slate-900">
                            {g.term}:{" "}
                          </dt>
                          <dd className="inline">{g.definition}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
            </article>

            {/* RIGHT COLUMN: Challenge 1, 2 & 3 Questions */}
            <form
              onSubmit={handleRequestSubmit}
              onKeyDown={handleFormKeyDown}
              className="space-y-5 lg:col-span-6"
            >
              {activePassage.questions.map((q) => {
                const grade = gradeResults?.[q.id];
                const challengeColor =
                  q.challenge === 1
                    ? "bg-emerald-100 text-emerald-800"
                    : q.challenge === 2
                    ? "bg-indigo-100 text-indigo-800"
                    : "bg-purple-100 text-purple-800";

                return (
                  <div
                    key={q.id}
                    id={`question_${q.id}`}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${challengeColor}`}
                      >
                        Challenge {q.challenge} • Q{q.question_number}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {q.marks} {q.marks === 1 ? "mark" : "marks"}
                      </span>
                    </div>

                    <p className="text-sm font-bold leading-snug text-slate-900 sm:text-base">
                      {q.prompt}
                    </p>

                    {q.type === "mcq" && (
                      <div className="mt-3 space-y-2">
                        {q.options.map((opt, idx) => {
                          const selected = userAnswers[q.id] === opt;
                          return (
                            <label
                              key={idx}
                              className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium transition ${
                                selected
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-950"
                                  : "border-slate-200 hover:bg-slate-50"
                              }`}
                            >
                              <input
                                type="radio"
                                name={q.id}
                                value={opt}
                                disabled={Boolean(gradeResults)}
                                checked={selected}
                                onChange={() => setTextAnswer(q.id, opt)}
                                className="h-4 w-4 text-indigo-600"
                              />
                              <span>{opt}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {q.type === "true_false" && (
                      <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead className="bg-slate-50 font-bold text-slate-600">
                            <tr>
                              <th className="p-2.5">Statement</th>
                              <th className="p-2.5 text-center">True</th>
                              <th className="p-2.5 text-center">False</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {q.statements.map((stmt, rowIdx) => {
                              const currentRowVal = Array.isArray(
                                userAnswers[q.id]
                              )
                                ? (userAnswers[q.id] as (boolean | null)[])[
                                    rowIdx
                                  ]
                                : null;

                              return (
                                <tr key={rowIdx}>
                                  <td className="p-2.5 text-slate-800">
                                    {stmt.text}
                                  </td>
                                  <td className="p-2.5 text-center">
                                    <button
                                      type="button"
                                      disabled={Boolean(gradeResults)}
                                      onClick={() =>
                                        setTrueFalseAnswer(
                                          q.id,
                                          rowIdx,
                                          true,
                                          q.statements.length
                                        )
                                      }
                                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                        currentRowVal === true
                                          ? "bg-indigo-600 text-white"
                                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                      }`}
                                    >
                                      True
                                    </button>
                                  </td>
                                  <td className="p-2.5 text-center">
                                    <button
                                      type="button"
                                      disabled={Boolean(gradeResults)}
                                      onClick={() =>
                                        setTrueFalseAnswer(
                                          q.id,
                                          rowIdx,
                                          false,
                                          q.statements.length
                                        )
                                      }
                                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                        currentRowVal === false
                                          ? "bg-indigo-600 text-white"
                                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                      }`}
                                    >
                                      False
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {q.type === "find_and_copy" && (
                      <input
                        type="text"
                        disabled={Boolean(gradeResults)}
                        value={
                          typeof userAnswers[q.id] === "string"
                            ? (userAnswers[q.id] as string)
                            : ""
                        }
                        onChange={(e) => setTextAnswer(q.id, e.target.value)}
                        placeholder="Type your answer from the text..."
                        className="mt-3 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:bg-slate-50"
                      />
                    )}

                    {q.type === "short_answer" && (
                      <textarea
                        rows={2}
                        disabled={Boolean(gradeResults)}
                        value={
                          typeof userAnswers[q.id] === "string"
                            ? (userAnswers[q.id] as string)
                            : ""
                        }
                        onChange={(e) => setTextAnswer(q.id, e.target.value)}
                        placeholder="Write your explanation in full sentences..."
                        className="mt-3 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:bg-slate-50"
                      />
                    )}

                    {grade && (
                      <div
                        className={`mt-3 rounded-xl border p-3 text-xs leading-relaxed ${
                          grade.awarded_marks === grade.max_marks
                            ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                            : grade.awarded_marks > 0
                            ? "border-amber-200 bg-amber-50 text-amber-950"
                            : "border-rose-200 bg-rose-50 text-rose-950"
                        }`}
                      >
                        <p className="font-extrabold">
                          {isParent
                            ? `Score: ${grade.awarded_marks} / ${grade.max_marks}`
                            : grade.awarded_marks === grade.max_marks
                            ? "✓ Spot on!"
                            : grade.awarded_marks > 0
                            ? "◐ Good try — nearly there!"
                            : "✗ Check the feedback below"}
                        </p>
                        <p className="mt-1">{grade.feedback}</p>
                        {grade.awarded_marks < grade.max_marks &&
                          q.type !== "mcq" &&
                          q.type !== "true_false" && (
                            <p className="mt-1.5 border-t border-black/10 pt-1.5">
                              <strong>Model Answer:</strong> {q.model_answer}
                            </p>
                          )}
                      </div>
                    )}
                  </div>
                );
              })}

              {!gradeResults && (
                <div className="space-y-2">
                  <button
                    type="submit"
                    disabled={grading}
                    className="w-full rounded-2xl bg-indigo-600 py-4 text-base font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {grading
                      ? "Marking Your Comprehension Answers..."
                      : "Submit & Mark Comprehension ✓"}
                  </button>
                  <p className="text-center text-xs text-slate-500">
                    Pressing Enter won&apos;t submit — you will always be asked to confirm before marking.
                  </p>
                </div>
              )}
            </form>
          </div>
        </>
      )}

      {/* Confirm Submit Pop-up */}
      {showSubmitConfirm && activePassage && !gradeResults && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="comp-submit-confirm-title"
          onClick={() => setShowSubmitConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {incompleteItems.length > 0 ? (
              <>
                <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-800">
                  Wait — Check Before Submitting
                </span>
                <h3
                  id="comp-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  You still have {incompleteItems.length} unfinished{" "}
                  {incompleteItems.length === 1 ? "question" : "questions"}!
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed <strong>{completedCount}</strong> of{" "}
                  <strong>{totalQuestions}</strong> questions. Any blank parts
                  will get zero marks if you submit now.
                </p>
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                  Missing: {incompleteItems.map((item) => item.label).join(", ")}
                </div>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={executeSubmitQuiz}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    Submit Anyway
                  </button>
                  <button
                    type="button"
                    onClick={handleGoToFirstIncomplete}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                  >
                    Go Back &amp; Finish
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                  Ready to Mark
                </span>
                <h3
                  id="comp-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  Submit your comprehension answers?
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed all <strong>{totalQuestions}</strong>{" "}
                  questions. Once you submit, you won&apos;t be able to edit
                  your answers.
                </p>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowSubmitConfirm(false)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    Keep Checking
                  </button>
                  <button
                    type="button"
                    onClick={executeSubmitQuiz}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                  >
                    Yes, Submit &amp; Mark ✓
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}