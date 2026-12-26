"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useParentAuth } from "../../components/ParentAuthProvider";
import type {
  VerbalPaper,
  VerbalQuestion,
  VerbalTopic,
} from "../../lib/verbalTypes";

const VERBAL_SESSION_KEY = "11plus_verbal_active_session_v1";
const VERBAL_HISTORY_KEY = "11plus_verbal_recent_prompts_v1";
const MAX_RECENT_PROMPTS = 40;
const ALPHABET_STRIP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

const CATEGORY_LABELS: Record<string, string> = {
  word: "Word & Meaning",
  code: "Codes & Letters",
  number: "Numbers & Equations",
  logic: "Logic & Deduction",
  spag: "Spelling & Grammar (Verbal Skills)",
  custom: "Custom Trainer Topics",
};

const CATEGORY_ORDER = ["word", "code", "number", "logic", "spag", "custom"];

interface QuestionCheckResult {
  isCorrect: boolean;
  note: string;
}

interface SavedVerbalSession {
  paper: VerbalPaper;
  answers: Record<string, string[]>;
  results: Record<string, QuestionCheckResult> | null;
  finalScore: { correct: number; total: number } | null;
  scoreSaved: boolean;
}

function readRecentPrompts(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(VERBAL_HISTORY_KEY);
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
    window.localStorage.setItem(VERBAL_HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // Ignore quota errors
  }
}

function getOptionTextByCode(q: VerbalQuestion, code: string): string {
  if (q.option_groups) {
    for (const g of q.option_groups) {
      const found = g.options.find((o) => o.code === code);
      if (found) return `${code}: ${found.text}`;
    }
  }
  const flat = q.options?.find((o) => o.code === code);
  return flat ? `${code}: ${flat.text}` : code;
}

function checkVerbalAnswer(
  q: VerbalQuestion,
  selected: string[]
): QuestionCheckResult {
  const expected = [...q.correct_options].sort();
  const picked = [...selected].sort();

  const correctLabel = expected
    .map((c) => getOptionTextByCode(q, c))
    .join("  &  ");

  if (picked.length === 0) {
    return {
      isCorrect: false,
      note: `No answer selected. Correct answer: ${correctLabel}.`,
    };
  }

  if (picked.length < q.select_count) {
    return {
      isCorrect: false,
      note: `Only ${picked.length} of ${q.select_count} answers selected. Correct answer: ${correctLabel}.`,
    };
  }

  const exact =
    picked.length === expected.length &&
    picked.every((code, idx) => code === expected[idx]);

  if (exact) {
    return { isCorrect: true, note: "Spot on!" };
  }

  return {
    isCorrect: false,
    note: `Not quite — correct answer: ${correctLabel}.`,
  };
}

export default function VerbalQuiz() {
  const { isParent } = useParentAuth();

  const [topics, setTopics] = useState<VerbalTopic[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<Set<string>>(
    new Set()
  );
  const [questionCount, setQuestionCount] = useState<20 | 25 | 30>(20);
  const [loadingTopics, setLoadingTopics] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add new trainer topic form (Parent Only)
  const [showAddTopic, setShowAddTopic] = useState(false);
  const [newTopicName, setNewTopicName] = useState("");
  const [newTopicPattern, setNewTopicPattern] = useState("");
  const [newSelectCount, setNewSelectCount] = useState<1 | 2>(1);
  const [newShowAlphabet, setNewShowAlphabet] = useState(false);
  const [savingTopic, setSavingTopic] = useState(false);

  // Active paper state
  const [paper, setPaper] = useState<VerbalPaper | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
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
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  useEffect(() => {
    async function init() {
      try {
        const raw = window.localStorage.getItem(VERBAL_SESSION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedVerbalSession;
          if (parsed.paper?.questions?.length > 0 && !parsed.finalScore) {
            setPaper(parsed.paper);
            setAnswers(parsed.answers || {});
            setResults(parsed.results || null);
            setFinalScore(null);
            setScoreSaved(Boolean(parsed.scoreSaved));
          } else {
            window.localStorage.removeItem(VERBAL_SESSION_KEY);
          }
        }
      } catch {
        window.localStorage.removeItem(VERBAL_SESSION_KEY);
      }

      try {
        const { data, error: fetchErr } = await supabase
          .from("verbal_topics")
          .select("*")
          .order("created_at", { ascending: true });

        if (fetchErr) throw fetchErr;
        const rows = (data || []) as VerbalTopic[];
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
            : "Could not load verbal topics.";
        setError(msg);
      } finally {
        setLoadingTopics(false);
      }
    }

    init();
  }, []);

  useEffect(() => {
    if (!paper || finalScore) {
      window.localStorage.removeItem(VERBAL_SESSION_KEY);
      return;
    }
    const snapshot: SavedVerbalSession = {
      paper,
      answers,
      results,
      finalScore,
      scoreSaved,
    };
    try {
      window.localStorage.setItem(VERBAL_SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore quota errors
    }
  }, [paper, answers, results, finalScore, scoreSaved]);

  useEffect(() => {
    if (!showSubmitConfirm) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowSubmitConfirm(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSubmitConfirm]);

  function toggleTopic(id: string) {
    setSelectedTopicIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function clearPaper() {
    window.localStorage.removeItem(VERBAL_SESSION_KEY);
    setPaper(null);
    setAnswers({});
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
        .from("verbal_topics")
        .insert({
          topic_name: newTopicName.trim(),
          category: "custom",
          generator_key: "custom",
          pattern_notes: newTopicPattern.trim(),
          select_count: newSelectCount,
          show_alphabet: newShowAlphabet,
          is_active: true,
          wrong_count: 0,
        })
        .select("*")
        .single();

      if (insertErr) throw insertErr;

      const added = data as VerbalTopic;
      setTopics((prev) => [...prev, added]);
      setSelectedTopicIds((prev) => new Set(prev).add(added.id));
      setNewTopicName("");
      setNewTopicPattern("");
      setNewSelectCount(1);
      setNewShowAlphabet(false);
      setShowAddTopic(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save topic.");
    } finally {
      setSavingTopic(false);
    }
  }

  async function handleGeneratePaper() {
    const activeList = topics.filter((t) => selectedTopicIds.has(t.id));
    if (activeList.length === 0) {
      setError("Select at least one verbal topic to build a paper.");
      return;
    }

    setGenerating(true);
    setError(null);

    try {
      const res = await fetch("/api/generate-verbal", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topics: activeList,
          questionCount,
          avoidQuestions: readRecentPrompts(),
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate paper.");

      const nextPaper = data.paper as VerbalPaper;
      recordRecentPrompts(nextPaper.questions.map((q) => q.prompt));

      clearPaper();
      setPaper(nextPaper);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to generate verbal paper."
      );
    } finally {
      setGenerating(false);
    }
  }

  function handleSelectOption(
    q: VerbalQuestion,
    code: string,
    groupCodes?: string[]
  ) {
    if (results) return;

    setAnswers((prev) => {
      const current = prev[q.id] || [];

      if (groupCodes) {
        const groupSet = new Set(groupCodes);
        const others = current.filter((c) => !groupSet.has(c));
        const toggled = current.includes(code) ? others : [...others, code];
        return { ...prev, [q.id]: toggled };
      }

      if (q.select_count === 1) {
        return { ...prev, [q.id]: [code] };
      }

      // Flat multi-select (Odd Two Out: pick 2)
      if (current.includes(code)) {
        return { ...prev, [q.id]: current.filter((c) => c !== code) };
      }
      if (current.length < 2) {
        return { ...prev, [q.id]: [...current, code] };
      }
      return { ...prev, [q.id]: [current[1], code] };
    });
  }

  function handleGoToFirstIncomplete() {
    setShowSubmitConfirm(false);
    if (!paper) return;
    const first = paper.questions.find(
      (q) => (answers[q.id] || []).length < q.select_count
    );
    if (!first) return;
    requestAnimationFrame(() => {
      document
        .getElementById(`vq_${first.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  async function executeSubmitPaper() {
    if (!paper || results) return;
    setShowSubmitConfirm(false);

    const checkedMap: Record<string, QuestionCheckResult> = {};
    let correctTotal = 0;
    const topicDelta = new Map<string, number>();

    for (const q of paper.questions) {
      const res = checkVerbalAnswer(q, answers[q.id] || []);
      checkedMap[q.id] = res;
      if (res.isCorrect) {
        correctTotal++;
        if (q.topic_id) {
          topicDelta.set(q.topic_id, (topicDelta.get(q.topic_id) || 0) - 1);
        }
      } else if (q.topic_id) {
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
            .rpc("record_verbal_topic_attempt", {
              p_topic_id: topicId,
              p_delta: delta,
            })
            .then(({ error: rpcErr }) => {
              if (rpcErr) {
                console.error(
                  "Failed to update verbal topic wrong_count:",
                  rpcErr.message
                );
              }
            });
        }
      }
    }

    if (paper.questions.length > 0 && !scoreSaved) {
      const { error: saveErr } = await supabase.from("quiz_sessions").insert({
        subject: "verbal",
        score: correctTotal,
        total_questions: paper.questions.length,
      });

      if (saveErr) {
        setSaveStatus(`Marked! (Could not save score: ${saveErr.message})`);
      } else {
        setScoreSaved(true);
        setSaveStatus("✓ Score saved to your Verbal Progress Tracker");
      }
    }
  }

  if (loadingTopics) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-600">
        Loading 11+ verbal reasoning topics...
      </div>
    );
  }

  const groupedTopics = CATEGORY_ORDER.map((cat) => ({
    cat,
    label: CATEGORY_LABELS[cat] || cat,
    items: topics.filter((t) => (t.category || "custom") === cat),
  })).filter((g) => g.items.length > 0);

  const incompleteLabels = paper
    ? paper.questions
        .map((q, idx) =>
          (answers[q.id] || []).length < q.select_count ? `Q${idx + 1}` : null
        )
        .filter((l): l is string => l !== null)
    : [];
  const totalQuestions = paper ? paper.questions.length : 0;
  const completedCount = totalQuestions - incompleteLabels.length;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!paper ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                11+ GL Verbal Reasoning Builder
              </span>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
                Build a Custom 11+ Verbal Test
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {isParent
                  ? "Fresh GL-style questions generated on the fly—giving extra practice on tricky topics—and saved under Verbal progress."
                  : "Fresh GL-style verbal puzzles generated on the fly, with extra practice on tricky topics."}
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

          {/* Parent-only Add Trainer Topic Form */}
          {isParent && showAddTopic && (
            <form
              onSubmit={handleAddTopic}
              className="mt-4 space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4"
            >
              <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-800">
                Save a New 11+ Verbal Topic Type
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={newTopicName}
                  onChange={(e) => setNewTopicName(e.target.value)}
                  placeholder="Topic name (e.g. Anagrams in Sentences)"
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  value={newTopicPattern}
                  onChange={(e) => setNewTopicPattern(e.target.value)}
                  placeholder="Rule / pattern description"
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                />
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-slate-700">
                <label className="flex items-center gap-1.5">
                  <span>Choices to pick:</span>
                  <select
                    value={newSelectCount}
                    onChange={(e) =>
                      setNewSelectCount(Number(e.target.value) === 2 ? 2 : 1)
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value={1}>1 option</option>
                    <option value={2}>2 options</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={newShowAlphabet}
                    onChange={(e) => setNewShowAlphabet(e.target.checked)}
                    className="h-3.5 w-3.5 rounded text-indigo-600"
                  />
                  <span>Show A–Z alphabet strip</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={savingTopic}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingTopic ? "Saving..." : "Save Topic to Verbal Builder"}
              </button>
            </form>
          )}

          {/* Grouped Topic Selector */}
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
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

            {groupedTopics.map((group) => (
              <div key={group.cat}>
                <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  {group.label}
                </p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {group.items.map((t) => {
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
            ))}
          </div>

          {/* Question Count (10 / 12 / 15) & Start Button */}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                2. Questions:
              </span>
              {([20, 25, 30] as const).map((cnt) => (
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
              onClick={handleGeneratePaper}
              className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {generating
                ? "✨ Creating Your Verbal Paper..."
                : `✨ Start ${questionCount}-Question Verbal Paper`}
            </button>
          </div>
        </div>
      ) : (
        /* ACTIVE VERBAL PAPER WORKSPACE */
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                {paper.paper_title}
              </h2>
              <p className="text-xs text-slate-500">
                {paper.questions.length} questions • Follow each question&apos;s
                pick-1 or pick-2 instruction
              </p>
            </div>

            <button
              type="button"
              onClick={clearPaper}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
            >
              ✨ New Verbal Paper
            </button>
          </div>

          {finalScore && (
            <div className="rounded-3xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 p-6 text-center text-white shadow-lg">
              {isParent ? (
                <>
                  <p className="text-xs font-extrabold uppercase tracking-widest text-white/90">
                    Verbal Paper Marked!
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
                    Awesome Verbal Brain Workout!
                  </h2>
                  <p className="mt-2 text-xs font-semibold text-white/95">
                    Check the explanations below to learn from every question.
                  </p>
                </>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={clearPaper}
                  className="rounded-xl bg-white px-6 py-3 text-sm font-extrabold text-indigo-700 shadow-sm transition hover:bg-indigo-50"
                >
                  ✨ Build Next Verbal Paper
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
          <div className="space-y-4">
            {paper.questions.map((q, idx) => {
              const selected = answers[q.id] || [];
              const res = results?.[q.id];
              const correctSet = new Set(q.correct_options);

              return (
                <div
                  key={q.id}
                  id={`vq_${q.id}`}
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

                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        q.select_count === 2
                          ? "bg-amber-100 text-amber-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {q.select_count === 2
                        ? `Pick 2 (${selected.length}/2)`
                        : "Pick 1"}
                    </span>
                  </div>

                  {q.show_alphabet && (
                    <div
                      className="mb-3 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-center font-mono text-[11px] font-bold tracking-widest text-slate-700"
                      aria-label="Alphabet helper"
                    >
                      {ALPHABET_STRIP.join(" ")}
                    </div>
                  )}

                  <p className="text-xs font-semibold text-slate-500">
                    {q.instruction}
                  </p>

                  <p className="mt-2 whitespace-pre-line font-mono text-base font-bold leading-relaxed text-slate-900 sm:text-lg">
                    {q.prompt}
                  </p>

                  {/* Two-Group Choices (A/B/C and X/Y/Z) */}
                  {q.option_groups ? (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {q.option_groups.map((group) => {
                        const gCodes = group.options.map((o) => o.code);
                        return (
                          <div
                            key={group.label}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                          >
                            <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                              {group.label} (pick 1)
                            </p>
                            <div className="space-y-1.5">
                              {group.options.map((opt) => {
                                const isPicked = selected.includes(opt.code);
                                const isAnswer = correctSet.has(opt.code);
                                let cls =
                                  "border-slate-200 bg-white text-slate-800 hover:bg-indigo-50/50";
                                if (results) {
                                  if (isAnswer) {
                                    cls =
                                      "border-emerald-500 bg-emerald-50 text-emerald-950";
                                  } else if (isPicked && !isAnswer) {
                                    cls =
                                      "border-rose-500 bg-rose-50 text-rose-950";
                                  } else {
                                    cls =
                                      "border-slate-200 bg-white/60 text-slate-400";
                                  }
                                } else if (isPicked) {
                                  cls =
                                    "border-indigo-600 bg-indigo-600 text-white shadow-sm";
                                }

                                return (
                                  <button
                                    key={opt.code}
                                    type="button"
                                    disabled={Boolean(results)}
                                    onClick={() =>
                                      handleSelectOption(q, opt.code, gCodes)
                                    }
                                    className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm font-bold transition ${cls}`}
                                  >
                                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-black/10 text-xs font-extrabold">
                                      {opt.code}
                                    </span>
                                    <span className="flex-1">{opt.text}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* Flat 5-Option Choices (A-E or A-D, N) */
                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(q.options || []).map((opt) => {
                        const isPicked = selected.includes(opt.code);
                        const isAnswer = correctSet.has(opt.code);
                        let cls =
                          "border-slate-200 bg-slate-50 text-slate-800 hover:bg-indigo-50/70";
                        if (results) {
                          if (isAnswer) {
                            cls =
                              "border-emerald-500 bg-emerald-50 text-emerald-950";
                          } else if (isPicked && !isAnswer) {
                            cls = "border-rose-500 bg-rose-50 text-rose-950";
                          } else {
                            cls = "border-slate-200 bg-white/60 text-slate-400";
                          }
                        } else if (isPicked) {
                          cls =
                            "border-indigo-600 bg-indigo-600 text-white shadow-sm";
                        }

                        return (
                          <button
                            key={opt.code}
                            type="button"
                            disabled={Boolean(results)}
                            onClick={() => handleSelectOption(q, opt.code)}
                            className={`flex w-full items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-bold transition ${cls}`}
                          >
                            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-black/10 text-xs font-extrabold">
                              {opt.code}
                            </span>
                            <span className="flex-1">{opt.text}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {res && (
                    <div
                      className={`mt-3.5 rounded-xl border p-3.5 text-xs leading-relaxed ${
                        res.isCorrect
                          ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                          : "border-rose-200 bg-rose-50 text-rose-950"
                      }`}
                    >
                      <p className="font-extrabold">
                        {res.isCorrect ? "✓ " : "✗ "}
                        {res.note}
                      </p>
                      <p className="mt-1.5 border-t border-black/10 pt-1.5 text-[11px] text-slate-800">
                        <strong>Explanation:</strong> {q.explanation}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}

            {!results && (
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(true)}
                className="w-full rounded-2xl bg-indigo-600 py-4 text-base font-extrabold text-white shadow-md transition hover:bg-indigo-700"
              >
                Mark My Verbal Paper ✓
              </button>
            )}
          </div>
        </div>
      )}

      {/* Confirm Submit Modal */}
      {showSubmitConfirm && paper && !results && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowSubmitConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {incompleteLabels.length > 0 ? (
              <>
                <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-800">
                  Wait — Check Before Submitting
                </span>
                <h3 className="mt-3 text-xl font-extrabold text-slate-900">
                  You still have {incompleteLabels.length} incomplete{" "}
                  {incompleteLabels.length === 1 ? "question" : "questions"}!
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed <strong>{completedCount}</strong> of{" "}
                  <strong>{totalQuestions}</strong> questions. Unfinished items
                  will be marked incorrect if you submit now.
                </p>
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                  Incomplete: {incompleteLabels.join(", ")}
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
                <h3 className="mt-3 text-xl font-extrabold text-slate-900">
                  Submit your verbal paper?
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed all <strong>{totalQuestions}</strong>{" "}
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