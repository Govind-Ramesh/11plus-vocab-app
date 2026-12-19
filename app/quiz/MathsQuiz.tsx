"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useParentAuth } from "../../components/ParentAuthProvider";

const MATHS_SESSION_KEY = "11plus_maths_active_session_v1";
const MATHS_HISTORY_KEY = "11plus_maths_recent_prompts_v1";
const MAX_RECENT_PROMPTS = 35;

interface MathTopic {
  id: string;
  topic_name: string;
  category: string;
  pattern_notes: string;
  is_active: boolean;
  wrong_count: number;
}

interface MathQuestion {
  id: string;
  topic_id: string;
  topic_name: string;
  section_label: string;
  prompt: string;
  hint: string;
  correct_answer: string;
  step_by_step: string;
}

interface MathPaper {
  paper_title: string;
  questions: MathQuestion[];
}

interface QuestionCheckResult {
  isCorrect: boolean;
  note: string;
}

interface SavedMathsSession {
  paper: MathPaper;
  answers: Record<string, string>;
  workingNotes: Record<string, string>;
  results: Record<string, QuestionCheckResult> | null;
  finalScore: { correct: number; total: number } | null;
  scoreSaved: boolean;
}

function readRecentPrompts(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MATHS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === "string");
  } catch {
    return [];
  }
}

function recordRecentPrompts(newPrompts: string[]) {
  if (typeof window === "undefined" || newPrompts.length === 0) return;
  try {
    const existing = readRecentPrompts();
    const merged = Array.from(
      new Set([...existing, ...newPrompts.map((p) => p.trim()).filter(Boolean)])
    ).slice(-MAX_RECENT_PROMPTS);
    window.localStorage.setItem(MATHS_HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function parseFractionOrNumber(raw: string): {
  num: number;
  den: number;
  isFraction: boolean;
  isSimplified: boolean;
} | null {
  const cleaned = raw.replace(/\s+/g, "").replace(/,/g, "");
  if (!cleaned) return null;

  // Mixed number e.g. "1 1/2"
  const mixedMatch = raw.trim().match(/^(-?\d+)\s+(\d+)\/(\d+)$/);
  if (mixedMatch) {
    const whole = Number(mixedMatch[1]);
    const n = Number(mixedMatch[2]);
    const d = Number(mixedMatch[3]);
    if (d === 0) return null;
    const sign = whole < 0 ? -1 : 1;
    const totalNum = sign * (Math.abs(whole) * d + n);
    return {
      num: totalNum,
      den: d,
      isFraction: true,
      isSimplified: gcd(totalNum, d) === 1,
    };
  }

  // Simple fraction "a/b"
  const fracMatch = cleaned.match(/^(-?\d+)\/(-?\d+)$/);
  if (fracMatch) {
    const n = Number(fracMatch[1]);
    const d = Number(fracMatch[2]);
    if (d === 0) return null;
    const normNum = d < 0 ? -n : n;
    const normDen = Math.abs(d);
    return {
      num: normNum,
      den: normDen,
      isFraction: true,
      isSimplified: gcd(normNum, normDen) === 1,
    };
  }

  // Plain integer or decimal
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const val = Number(cleaned);
    if (!Number.isFinite(val)) return null;
    return {
      num: val,
      den: 1,
      isFraction: false,
      isSimplified: true,
    };
  }

  return null;
}

function checkMathAnswer(
  studentRaw: string,
  correctRaw: string
): QuestionCheckResult {
  const studentTrim = studentRaw.trim();
  const correctTrim = correctRaw.trim();

  if (!studentTrim) {
    return {
      isCorrect: false,
      note: `No answer entered. Correct answer: ${correctTrim}`,
    };
  }

  if (
    studentTrim.replace(/\s+/g, "").toLowerCase() ===
    correctTrim.replace(/\s+/g, "").toLowerCase()
  ) {
    return { isCorrect: true, note: "Spot on!" };
  }

  const sVal = parseFractionOrNumber(studentTrim);
  const cVal = parseFractionOrNumber(correctTrim);

  if (sVal && cVal) {
    const numericallyEqual =
      Math.abs(sVal.num * cVal.den - cVal.num * sVal.den) < 1e-9;

    if (numericallyEqual) {
      if (
        cVal.isFraction &&
        sVal.isFraction &&
        !sVal.isSimplified &&
        cVal.isSimplified
      ) {
        return {
          isCorrect: true,
          note: `Right value! Tip: In the 11+, simplify ${studentTrim} down to ${correctTrim}.`,
        };
      }
      return { isCorrect: true, note: "Correct!" };
    }
  }

  return {
    isCorrect: false,
    note: `Not quite — the correct answer is ${correctTrim}.`,
  };
}

export default function MathsQuiz() {
  const { isParent } = useParentAuth();
  const [topics, setTopics] = useState<MathTopic[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<Set<string>>(
    new Set()
  );
  const [questionCount, setQuestionCount] = useState<number>(12);
  const [loadingTopics, setLoadingTopics] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add new trainer topic form (Parent Only)
  const [showAddTopic, setShowAddTopic] = useState(false);
  const [newTopicName, setNewTopicName] = useState("");
  const [newTopicPattern, setNewTopicPattern] = useState("");
  const [savingTopic, setSavingTopic] = useState(false);

  // Active paper & answers
  const [paper, setPaper] = useState<MathPaper | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [workingNotes, setWorkingNotes] = useState<Record<string, string>>({});
  const [openWorking, setOpenWorking] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<
    string,
    QuestionCheckResult
  > | null>(null);
  const [finalScore, setFinalScore] = useState<{
    correct: number;
    total: number;
  } | null>(null);
  const [scoreSaved, setScoreSaved] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // Confirmation modal before marking
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Load topics from Supabase & restore only an in-progress (unfinished) paper
  useEffect(() => {
    async function init() {
      try {
        const raw = window.localStorage.getItem(MATHS_SESSION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedMathsSession;
          if (parsed.paper?.questions?.length > 0 && !parsed.finalScore) {
            setPaper(parsed.paper);
            setAnswers(parsed.answers || {});
            setWorkingNotes(parsed.workingNotes || {});
            setResults(parsed.results || null);
            setFinalScore(null);
            setScoreSaved(Boolean(parsed.scoreSaved));
          } else {
            window.localStorage.removeItem(MATHS_SESSION_KEY);
          }
        }
      } catch {
        window.localStorage.removeItem(MATHS_SESSION_KEY);
      }

      try {
        const { data, error: fetchErr } = await supabase
          .from("math_topics")
          .select("*")
          .order("created_at", { ascending: true });

        if (fetchErr) throw fetchErr;
        const rows = (data || []) as MathTopic[];
        setTopics(rows);
        setSelectedTopicIds(
          new Set(rows.filter((t) => t.is_active).map((t) => t.id))
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : "Could not load maths topics.";
        setError(msg);
      } finally {
        setLoadingTopics(false);
      }
    }

    init();
  }, []);

  // Keep only unfinished active papers safe in localStorage
  useEffect(() => {
    if (!paper || finalScore) {
      window.localStorage.removeItem(MATHS_SESSION_KEY);
      return;
    }
    const snapshot: SavedMathsSession = {
      paper,
      answers,
      workingNotes,
      results,
      finalScore,
      scoreSaved,
    };
    try {
      window.localStorage.setItem(MATHS_SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage errors
    }
  }, [paper, answers, workingNotes, results, finalScore, scoreSaved]);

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

  function toggleTopic(id: string) {
    setSelectedTopicIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function clearPaper() {
    window.localStorage.removeItem(MATHS_SESSION_KEY);
    setPaper(null);
    setAnswers({});
    setWorkingNotes({});
    setOpenWorking({});
    setResults(null);
    setFinalScore(null);
    setScoreSaved(false);
    setSaveStatus(null);
    setShowSubmitConfirm(false);
  }

  async function handleAddTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!newTopicName.trim() || !newTopicPattern.trim()) return;

    setSavingTopic(true);
    setError(null);

    try {
      const { data, error: insertErr } = await supabase
        .from("math_topics")
        .insert({
          topic_name: newTopicName.trim(),
          category: "custom",
          pattern_notes: newTopicPattern.trim(),
          is_active: true,
          wrong_count: 0,
        })
        .select("*")
        .single();

      if (insertErr) throw insertErr;

      const added = data as MathTopic;
      setTopics((prev) => [...prev, added]);
      setSelectedTopicIds((prev) => new Set(prev).add(added.id));
      setNewTopicName("");
      setNewTopicPattern("");
      setShowAddTopic(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save topic.");
    } finally {
      setSavingTopic(false);
    }
  }

  async function handleGenerateMixedPaper() {
    const activeList = topics.filter((t) => selectedTopicIds.has(t.id));
    if (activeList.length === 0) {
      setError("Select at least one maths topic to build a paper.");
      return;
    }

    setGenerating(true);
    setError(null);

    try {
      const avoidQuestions = readRecentPrompts();

      const res = await fetch("/api/generate-maths", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topics: activeList,
          questionCount,
          avoidQuestions,
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate paper.");

      const nextPaper = data.paper as MathPaper;
      recordRecentPrompts(nextPaper.questions.map((q) => q.prompt));

      clearPaper();
      setPaper(nextPaper);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to generate maths paper."
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleUploadSampleSheet(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setGenerating(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("questionCount", String(questionCount));
      formData.append("avoidQuestions", JSON.stringify(readRecentPrompts()));

      const res = await fetch("/api/generate-maths", {
        method: "POST",
        cache: "no-store",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to process worksheet.");

      const nextPaper = data.paper as MathPaper;
      recordRecentPrompts(nextPaper.questions.map((q) => q.prompt));

      clearPaper();
      setPaper(nextPaper);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error processing sample worksheet."
      );
    } finally {
      setGenerating(false);
      e.target.value = "";
    }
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
      if (paper) {
        const currentId = target.id.replace(/^ans_/, "");
        const idx = paper.questions.findIndex((q) => q.id === currentId);
        if (idx >= 0 && idx < paper.questions.length - 1) {
          const nextEl = document.getElementById(
            `ans_${paper.questions[idx + 1].id}`
          );
          nextEl?.focus();
          nextEl?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    }
  }

  function handleRequestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!paper || results) return;
    setShowSubmitConfirm(true);
  }

  function handleGoToFirstUnanswered() {
    setShowSubmitConfirm(false);
    if (!paper) return;
    const firstBlank = paper.questions.find(
      (q) => (answers[q.id] || "").trim().length === 0
    );
    if (!firstBlank) return;

    requestAnimationFrame(() => {
      const card = document.getElementById(`question_${firstBlank.id}`);
      const input = document.getElementById(`ans_${firstBlank.id}`);
      card?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus({ preventScroll: true });
    });
  }

  async function executeSubmitPaper() {
    if (!paper || results) return;
    setShowSubmitConfirm(false);

    const checkedMap: Record<string, QuestionCheckResult> = {};
    let correctTotal = 0;

    const topicDelta = new Map<string, number>();

    for (const q of paper.questions) {
      const res = checkMathAnswer(answers[q.id] || "", q.correct_answer);
      checkedMap[q.id] = res;
      if (res.isCorrect) {
        correctTotal++;
        if (q.topic_id && q.topic_id !== "custom") {
          topicDelta.set(q.topic_id, (topicDelta.get(q.topic_id) || 0) - 1);
        }
      } else if (q.topic_id && q.topic_id !== "custom") {
        topicDelta.set(q.topic_id, (topicDelta.get(q.topic_id) || 0) + 1);
      }
    }

    setResults(checkedMap);
    setFinalScore({ correct: correctTotal, total: paper.questions.length });
    recordRecentPrompts(paper.questions.map((q) => q.prompt));

    for (const [topicId, delta] of topicDelta.entries()) {
      const existing = topics.find((t) => t.id === topicId);
      if (existing && delta !== 0) {
        const nextWrong = Math.max(0, (existing.wrong_count || 0) + delta);
        if (nextWrong !== existing.wrong_count) {
          setTopics((prev) =>
            prev.map((t) =>
              t.id === topicId ? { ...t, wrong_count: nextWrong } : t
            )
          );
          supabase
            .rpc("record_math_topic_attempt", {
              p_topic_id: topicId,
              p_delta: delta,
            })
            .then(({ error: rpcErr }) => {
              if (rpcErr) {
                console.error(
                  "Failed to update math topic wrong_count:",
                  rpcErr.message
                );
              }
            });
        }
      }
    }

    if (paper.questions.length > 0 && !scoreSaved) {
      const { error: saveErr } = await supabase.from("quiz_sessions").insert({
        subject: "maths",
        score: correctTotal,
        total_questions: paper.questions.length,
      });

      if (saveErr) {
        setSaveStatus(`Marked! (Could not save score: ${saveErr.message})`);
      } else {
        setScoreSaved(true);
        setSaveStatus("✓ Score saved to your Maths Progress Tracker");
      }
    }
  }

  if (loadingTopics) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-600">
        Loading 11+ maths topics...
      </div>
    );
  }

  const unansweredLabels = paper
    ? paper.questions
        .map((q, idx) =>
          (answers[q.id] || "").trim().length === 0 ? `Q${idx + 1}` : null
        )
        .filter((label): label is string => label !== null)
    : [];
  const totalQuestions = paper ? paper.questions.length : 0;
  const answeredCount = totalQuestions - unansweredLabels.length;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* SETUP CARD: Choose Topics & Generate Mixed Paper */}
      {!paper ? (
        <div className="mx-auto max-w-3xl rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                11+ Mixed Maths Paper Builder
              </span>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
                Build a Custom 11+ Maths Test
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {isParent
                  ? "Combines your selected topics on the fly—giving extra practice on tricky topics—and saves only your score."
                  : "Combines your selected topics on the fly and gives extra practice on tricky topics."}
              </p>
            </div>

            {isParent && (
              <button
                type="button"
                onClick={() => setShowAddTopic((prev) => !prev)}
                className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-extrabold text-indigo-700 transition hover:bg-indigo-100"
              >
                {showAddTopic ? "✕ Close" : "+ Add Trainer Topic"}
              </button>
            )}
          </div>

          {/* Add New Topic Form (Parent Only) */}
          {isParent && showAddTopic && (
            <form
              onSubmit={handleAddTopic}
              className="mt-4 space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4"
            >
              <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-800">
                Save a New 11+ Topic Type
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={newTopicName}
                  onChange={(e) => setNewTopicName(e.target.value)}
                  placeholder="Topic name (e.g. Percentages)"
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  value={newTopicPattern}
                  onChange={(e) => setNewTopicPattern(e.target.value)}
                  placeholder="Example pattern (e.g. Find 15% of 240)"
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={savingTopic}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingTopic ? "Saving..." : "Save Topic to Paper Builder"}
              </button>
            </form>
          )}

          {/* Compact Topic Selection Grid (Topics Only) */}
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                1. Topics Included ({selectedTopicIds.size} of {topics.length})
              </span>
              <div className="flex gap-2 text-xs font-bold">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedTopicIds(new Set(topics.map((t) => t.id)))
                  }
                  className="text-indigo-600 hover:underline"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedTopicIds(new Set())}
                  className="text-slate-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {topics.map((t) => {
                const checked = selectedTopicIds.has(t.id);
                return (
                  <label
                    key={t.id}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 transition ${
                      checked
                        ? "border-indigo-500 bg-indigo-50/70"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTopic(t.id)}
                      className="h-3.5 w-3.5 shrink-0 rounded text-indigo-600"
                    />
                    <span className="flex-1 truncate text-xs font-bold text-slate-800 sm:text-sm">
                      {t.topic_name}
                    </span>
                    {t.wrong_count > 0 && (
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                        🎯 {t.wrong_count}×
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Question Count & Start Button */}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                2. Questions:
              </span>
              {[10, 12, 15].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setQuestionCount(cnt)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                    questionCount === cnt
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {cnt} Qs
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={generating || selectedTopicIds.size === 0}
              onClick={handleGenerateMixedPaper}
              className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {generating
                ? "✨ Creating Your Maths Paper..."
                : `✨ Start ${questionCount}-Question Mixed Paper`}
            </button>
          </div>

          {/* Optional: Upload a New Trainer Sheet to Match Its Style (Parent Only) */}
          {isParent && (
            <div className="mt-5 border-t border-slate-100 pt-4 text-center">
              <p className="text-xs font-semibold text-slate-500">
                Got a new worksheet from the trainer? Generate fresh problems matching its pattern:
              </p>
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100">
                <span>📄 Upload Trainer Sheet to Match Pattern</span>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={handleUploadSampleSheet}
                  disabled={generating}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>
      ) : (
        /* ACTIVE MATHS PAPER WORKSPACE */
        <div className="mx-auto max-w-3xl space-y-5">
          {/* Paper Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                {paper.paper_title}
              </h2>
              <p className="text-xs text-slate-500">
                {paper.questions.length} questions • Use{" "}
                <code className="rounded bg-slate-100 px-1 font-bold">/</code> for
                fractions (e.g. <code className="rounded bg-slate-100 px-1">3/16</code>)
              </p>
            </div>

            <button
              type="button"
              onClick={clearPaper}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
            >
              ✨ New Maths Paper
            </button>
          </div>

          {/* Final Banner (Score Hidden Unless Parent Logged In) */}
          {finalScore && (
            <div className="rounded-3xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 p-6 text-center text-white shadow-lg">
              {isParent ? (
                <>
                  <p className="text-xs font-extrabold uppercase tracking-widest text-white/90">
                    Maths Paper Marked!
                  </p>
                  <h2 className="mt-1 text-3xl font-black sm:text-4xl">
                    You scored {finalScore.correct} / {finalScore.total} (
                    {finalScore.total > 0
                      ? Math.round((finalScore.correct / finalScore.total) * 100)
                      : 0}
                    %)
                  </h2>
                  {saveStatus && (
                    <p className="mt-2 text-xs font-semibold text-white/95">
                      {saveStatus}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs font-extrabold uppercase tracking-widest text-white/90">
                    Paper Finished!
                  </p>
                  <h2 className="mt-1 text-3xl font-black sm:text-4xl">
                    Great work checking your steps!
                  </h2>
                  <p className="mt-2 text-xs font-semibold text-white/95">
                    Review the step-by-step solutions below for every question.
                  </p>
                </>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={clearPaper}
                  className="rounded-xl bg-white px-6 py-3 text-sm font-extrabold text-indigo-700 shadow-sm transition hover:bg-indigo-50"
                >
                  ✨ Build Next Maths Paper
                </button>
                {isParent && (
                  <Link
                    href="/progress"
                    onClick={clearPaper}
                    className="rounded-xl bg-white/20 px-5 py-3 text-sm font-bold text-white backdrop-blur-sm transition hover:bg-white/30"
                  >
                    View Progress 📈
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Questions List */}
          <form
            onSubmit={handleRequestSubmit}
            onKeyDown={handleFormKeyDown}
            className="space-y-4"
          >
            {paper.questions.map((q, idx) => {
              const res = results?.[q.id];
              const showScratch = Boolean(openWorking[q.id]);

              return (
                <div
                  key={q.id}
                  id={`question_${q.id}`}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-extrabold text-indigo-800">
                        Q{idx + 1}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {q.topic_name}
                      </span>
                    </div>

                    {!results && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenWorking((prev) => ({
                            ...prev,
                            [q.id]: !prev[q.id],
                          }))
                        }
                        className="text-xs font-bold text-indigo-600 hover:underline"
                      >
                        {showScratch ? "Hide working box" : "✏️ Show working box"}
                      </button>
                    )}
                  </div>

                  {/* Math Problem Statement */}
                  <p className="font-mono text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                    {q.prompt}
                  </p>

                  {/* Optional Working-Out Scratchpad */}
                  {showScratch && !results && (
                    <textarea
                      rows={2}
                      value={workingNotes[q.id] || ""}
                      onChange={(e) =>
                        setWorkingNotes((prev) => ({
                          ...prev,
                          [q.id]: e.target.value,
                        }))
                      }
                      placeholder="Jot down your BODMAS steps or rough working here..."
                      className="mt-2.5 w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-indigo-400 focus:outline-none"
                    />
                  )}

                  {/* Answer Box */}
                  <div className="mt-3 flex items-center gap-3">
                    <label
                      htmlFor={`ans_${q.id}`}
                      className="text-xs font-extrabold uppercase tracking-wider text-slate-500"
                    >
                      Answer:
                    </label>
                    <input
                      id={`ans_${q.id}`}
                      type="text"
                      autoComplete="off"
                      disabled={Boolean(results)}
                      value={answers[q.id] || ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [q.id]: e.target.value,
                        }))
                      }
                      placeholder="Type number or fraction (e.g. 3/16)"
                      className="max-w-xs flex-1 rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-base font-bold text-slate-900 focus:border-indigo-500 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>

                  {/* Instant Marking & Step-by-Step Working */}
                  {res && (
                    <div
                      className={`mt-3 rounded-xl border p-3.5 text-xs leading-relaxed ${
                        res.isCorrect
                          ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                          : "border-rose-200 bg-rose-50 text-rose-950"
                      }`}
                    >
                      <p className="font-extrabold">
                        {res.isCorrect ? "✓ " : "✗ "}
                        {res.note}
                      </p>
                      <p className="mt-1.5 border-t border-black/10 pt-1.5 font-mono text-[11px] text-slate-800">
                        <strong>Step-by-step:</strong> {q.step_by_step}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}

            {!results && (
              <div className="space-y-2">
                <button
                  type="submit"
                  className="w-full rounded-2xl bg-indigo-600 py-4 text-base font-extrabold text-white shadow-md transition hover:bg-indigo-700"
                >
                  Mark My Maths Paper ✓
                </button>
                <p className="text-center text-xs text-slate-500">
                  Pressing Enter moves to the next question — you will always be asked to confirm before marking.
                </p>
              </div>
            )}
          </form>
        </div>
      )}

      {/* Confirm Submit Pop-up */}
      {showSubmitConfirm && paper && !results && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="maths-submit-confirm-title"
          onClick={() => setShowSubmitConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {unansweredLabels.length > 0 ? (
              <>
                <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-800">
                  Wait — Check Before Submitting
                </span>
                <h3
                  id="maths-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  You still have {unansweredLabels.length} unanswered{" "}
                  {unansweredLabels.length === 1 ? "question" : "questions"}!
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve answered <strong>{answeredCount}</strong> of{" "}
                  <strong>{totalQuestions}</strong> questions. Any blank
                  questions will be marked incorrect if you submit now.
                </p>
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                  Blank: {unansweredLabels.join(", ")}
                </div>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={executeSubmitPaper}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    Submit Anyway
                  </button>
                  <button
                    type="button"
                    onClick={handleGoToFirstUnanswered}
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
                  id="maths-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  Submit your maths paper?
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve answered all <strong>{totalQuestions}</strong>{" "}
                  questions. Once you submit, you won&apos;t be able to change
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
                    onClick={executeSubmitPaper}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                  >
                    Yes, Mark My Paper ✓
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