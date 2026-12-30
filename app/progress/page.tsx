"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import ParentGate from "../../components/ParentGate";
import ParentMfaPanel from "../../components/ParentMfaPanel";

interface QuizSessionRow {
  id: string;
  subject: string;
  score: number;
  total_questions: number;
  percentage: number;
  created_at: string;
}

const SUBJECT_TABS = [
  { id: "vocab", label: "Vocabulary", icon: "📚" },
  { id: "comprehension", label: "Comprehension", icon: "📖" },
  { id: "maths", label: "Maths", icon: "🔢" },
  { id: "verbal", label: "Verbal", icon: "🧠" },
  { id: "mock", label: "Mock Tests", icon: "📝" },
  { id: "all", label: "All Subjects", icon: "🌟" },
] as const;

const MOCK_PRESETS = [34, 50, 66] as const;

function normalizeSubjectKey(raw: string): string {
  const cleaned = (raw || "").toLowerCase().trim();
  if (cleaned === "math") return "maths";
  if (cleaned === "mock test" || cleaned === "mock_test") return "mock";
  return cleaned;
}

function getTodayInputValue(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatShortDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function formatFullDateTime(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getSubjectLabel(subject: string) {
  const normalized = normalizeSubjectKey(subject);
  const match = SUBJECT_TABS.find((t) => t.id === normalized);
  return match ? `${match.icon} ${match.label}` : subject;
}

function getComparisonEncouragement(
  latest: QuizSessionRow,
  previous: QuizSessionRow
) {
  const diff = latest.percentage - previous.percentage;

  if (diff > 0) {
    return {
      badge: "🚀 Level Up!",
      pillClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
      headline: `You jumped up by +${diff}% compared to your previous test!`,
      subtext:
        "Brilliant progress—your hard work is paying off right before your eyes!",
    };
  }
  if (diff === 0) {
    return {
      badge: "🎯 Rock Solid!",
      pillClass: "bg-indigo-100 text-indigo-800 border-indigo-200",
      headline: `You matched your ${latest.percentage}% score with steady focus!`,
      subtext:
        latest.total_questions > previous.total_questions
          ? `Even better, you answered ${latest.total_questions} questions this time (up from ${previous.total_questions})!`
          : "Consistency is a superpower for 11+ exam day. Ready to push even higher next round?",
    };
  }
  return {
    badge: "💪 Keep Going!",
    pillClass: "bg-amber-100 text-amber-900 border-amber-200",
    headline: "Every practice round builds stronger 11+ brain muscles!",
    subtext:
      latest.total_questions > previous.total_questions
        ? `You tackled ${latest.total_questions} questions this round compared to ${previous.total_questions} last time—great stamina!`
        : "Some sets are extra tricky. Take another quick spin and see if you can beat your previous score!",
  };
}

function ProgressDashboard() {
  const [sessions, setSessions] = useState<QuizSessionRow[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string>("vocab");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Manual Mock Test mark entry state
  const [mockScore, setMockScore] = useState<string>("");
  const [mockTotal, setMockTotal] = useState<string>("34");
  const [mockDate, setMockDate] = useState<string>(() => getTodayInputValue());
  const [savingMock, setSavingMock] = useState(false);
  const [mockError, setMockError] = useState<string | null>(null);
  const [mockSuccess, setMockSuccess] = useState<string | null>(null);

  useEffect(() => {
    async function fetchSessions() {
      setLoading(true);
      setError(null);
      try {
        const { data, error: fetchError } = await supabase
          .from("quiz_sessions")
          .select("id, subject, score, total_questions, percentage, created_at")
          .order("created_at", { ascending: false })
          .limit(100);

        if (fetchError) throw fetchError;
        setSessions((data || []) as QuizSessionRow[]);
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : "Could not load progress history.";
        setError(msg);
      } finally {
        setLoading(false);
      }
    }

    fetchSessions();
  }, []);

  const previewPct = useMemo(() => {
    const s = Number(mockScore);
    const t = Number(mockTotal);
    if (
      mockScore.trim() === "" ||
      mockTotal.trim() === "" ||
      !Number.isInteger(s) ||
      !Number.isInteger(t) ||
      t <= 0 ||
      s < 0 ||
      s > t
    ) {
      return null;
    }
    return Math.round((s / t) * 100);
  }, [mockScore, mockTotal]);

  async function handleSaveMockScore(e: React.FormEvent) {
    e.preventDefault();
    setMockError(null);
    setMockSuccess(null);

    const parsedScore = Number(mockScore);
    const parsedTotal = Number(mockTotal);

    if (
      mockTotal.trim() === "" ||
      !Number.isInteger(parsedTotal) ||
      parsedTotal < 1
    ) {
      setMockError("Enter a valid whole number for total questions (at least 1).");
      return;
    }
    if (
      mockScore.trim() === "" ||
      !Number.isInteger(parsedScore) ||
      parsedScore < 0
    ) {
      setMockError("Enter a valid whole number for marks scored (0 or higher).");
      return;
    }
    if (parsedScore > parsedTotal) {
      setMockError("Marks scored cannot be greater than total questions.");
      return;
    }

    setSavingMock(true);

    try {
      const payload: {
        subject: string;
        score: number;
        total_questions: number;
        created_at?: string;
      } = {
        subject: "mock",
        score: parsedScore,
        total_questions: parsedTotal,
      };

      if (mockDate && mockDate !== getTodayInputValue()) {
        payload.created_at = new Date(`${mockDate}T12:00:00`).toISOString();
      }

      const { data, error: insertError } = await supabase
        .from("quiz_sessions")
        .insert(payload)
        .select("id, subject, score, total_questions, percentage, created_at")
        .single();

      if (insertError) throw insertError;

      const savedRow = data as QuizSessionRow;
      const normalizedRow: QuizSessionRow = {
        ...savedRow,
        percentage:
          typeof savedRow.percentage === "number"
            ? savedRow.percentage
            : Math.round((savedRow.score / savedRow.total_questions) * 100),
      };

      setSessions((prev) =>
        [normalizedRow, ...prev].sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
      );
      setMockScore("");
      setMockDate(getTodayInputValue());
      setMockSuccess(
        `Saved ${normalizedRow.score}/${normalizedRow.total_questions} (${normalizedRow.percentage}%) to Mock Tests progress!`
      );
    } catch (err: unknown) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Could not save mock test marks.";

      if (rawMsg.toLowerCase().includes("check constraint")) {
        setMockError(
          `${rawMsg} — update the quiz_sessions subject check constraint in Supabase to allow 'mock'.`
        );
      } else {
        setMockError(rawMsg);
      }
    } finally {
      setSavingMock(false);
    }
  }

  const filteredSessions = useMemo(() => {
    if (selectedSubject === "all") return sessions;
    return sessions.filter(
      (s) => normalizeSubjectKey(s.subject) === selectedSubject
    );
  }, [sessions, selectedSubject]);

  const stats = useMemo(() => {
    if (filteredSessions.length === 0) {
      return {
        totalSessions: 0,
        totalQuestions: 0,
        totalScore: 0,
        overallAccuracy: 0,
        bestSession: null as QuizSessionRow | null,
      };
    }

    const totalQuestions = filteredSessions.reduce(
      (sum, s) => sum + s.total_questions,
      0
    );
    const totalScore = filteredSessions.reduce((sum, s) => sum + s.score, 0);
    const overallAccuracy =
      totalQuestions > 0 ? Math.round((totalScore / totalQuestions) * 100) : 0;

    const bestSession = filteredSessions.reduce((best, curr) =>
      curr.percentage > best.percentage ||
      (curr.percentage === best.percentage &&
        curr.total_questions > best.total_questions)
        ? curr
        : best
    );

    return {
      totalSessions: filteredSessions.length,
      totalQuestions,
      totalScore,
      overallAccuracy,
      bestSession,
    };
  }, [filteredSessions]);

  const chartSessions = useMemo(() => {
    return [...filteredSessions].slice(0, 12).reverse();
  }, [filteredSessions]);

  const latestTest = filteredSessions[0] || null;
  const previousTest = filteredSessions[1] || null;

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
            My 11+ Progress Tracker
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track your practice sessions, compare your last two tests, and watch your score climb!
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/quiz"
            className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700"
          >
            Practice Quiz
          </Link>
          <Link
            href="/mock"
            className="inline-flex items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-extrabold text-indigo-700 transition hover:bg-indigo-100"
          >
            Mock Test
          </Link>
        </div>
      </div>

      {/* Optional TOTP MFA & Sign Out All Devices */}
      <div className="mt-5">
        <ParentMfaPanel />
      </div>

      {/* Subject Filter Tabs */}
      <div className="mt-6 flex flex-wrap gap-2">
        {SUBJECT_TABS.map((tab) => {
          const active = selectedSubject === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSelectedSubject(tab.id);
                setMockError(null);
                setMockSuccess(null);
              }}
              className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold transition ${
                active
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Record Mock Test Marks Card (Mock Tests tab only) */}
      {selectedSubject === "mock" && (
        <section className="mt-6 rounded-3xl border border-indigo-100 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                📝 Enter Mock Test Marks
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                After marking your child&apos;s notebook answers against the mock paper key, save the score here.
              </p>
            </div>
            {previewPct !== null && (
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-sm font-extrabold text-indigo-700">
                {previewPct}%
              </span>
            )}
          </div>

          <form onSubmit={handleSaveMockScore} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="mock-score"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-500"
                >
                  Marks Scored
                </label>
                <input
                  id="mock-score"
                  type="number"
                  min={0}
                  max={Number(mockTotal) || undefined}
                  step={1}
                  inputMode="numeric"
                  value={mockScore}
                  onChange={(e) => {
                    setMockScore(e.target.value);
                    setMockError(null);
                    setMockSuccess(null);
                  }}
                  placeholder="e.g. 24"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-bold text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="mock-total"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-500"
                >
                  Total Questions
                </label>
                <input
                  id="mock-total"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={mockTotal}
                  onChange={(e) => {
                    setMockTotal(e.target.value);
                    setMockError(null);
                    setMockSuccess(null);
                  }}
                  placeholder="e.g. 34"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-bold text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <div className="mt-2 flex gap-1.5">
                  {MOCK_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setMockTotal(String(preset));
                        setMockError(null);
                        setMockSuccess(null);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                        mockTotal === String(preset)
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {preset} Qs
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="mock-date"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-500"
                >
                  Test Date
                </label>
                <input
                  id="mock-date"
                  type="date"
                  max={getTodayInputValue()}
                  value={mockDate}
                  onChange={(e) => {
                    setMockDate(e.target.value);
                    setMockError(null);
                    setMockSuccess(null);
                  }}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            {mockError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                {mockError}
              </div>
            )}

            {mockSuccess && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800">
                ✓ {mockSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={savingMock}
              className="w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50 sm:w-auto"
            >
              {savingMock ? "Saving Marks..." : "Save Mock Test Score"}
            </button>
          </form>
        </section>
      )}

      {loading && (
        <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-500">
          Loading your progress chart...
        </div>
      )}

      {error && (
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && filteredSessions.length === 0 && (
        <div className="mt-8 rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-indigo-50 text-3xl">
            {selectedSubject === "mock" ? "📝" : "🌟"}
          </div>
          <h2 className="mt-4 text-xl font-extrabold text-slate-900">
            No {selectedSubject === "all" ? "" : getSubjectLabel(selectedSubject)}{" "}
            sessions recorded yet!
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            {selectedSubject === "mock"
              ? "Enter your child's marks in the form above after completing a mock paper, and your mock progress chart will appear right here."
              : "Complete a practice quiz and your score will appear here automatically."}
          </p>
          <Link
            href={selectedSubject === "mock" ? "/mock" : "/quiz"}
            className="mt-6 inline-block rounded-xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white hover:bg-indigo-700"
          >
            {selectedSubject === "mock" ? "Start a Mock Test" : "Take Your First Quiz"}
          </Link>
        </div>
      )}

      {!loading && !error && filteredSessions.length > 0 && (
        <div className="mt-6 space-y-6">
          {/* Last Two Tests Comparison */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-slate-900">
                ⚡ Last Two Tests Comparison
              </h2>
              {latestTest && previousTest && (
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-extrabold ${
                    getComparisonEncouragement(latestTest, previousTest).pillClass
                  }`}
                >
                  {getComparisonEncouragement(latestTest, previousTest).badge}
                </span>
              )}
            </div>

            {latestTest && previousTest ? (
              <>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
                      <span>Previous Test</span>
                      <span>{formatFullDateTime(previousTest.created_at)}</span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-3">
                      <span className="text-3xl font-black text-slate-800">
                        {previousTest.percentage}%
                      </span>
                      <span className="text-sm font-semibold text-slate-600">
                        ({previousTest.score} / {previousTest.total_questions} right)
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {previousTest.total_questions} questions answered
                    </p>
                  </div>

                  <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/60 p-4">
                    <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-indigo-600">
                      <span>Latest Test</span>
                      <span>{formatFullDateTime(latestTest.created_at)}</span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-3">
                      <span className="text-3xl font-black text-indigo-950">
                        {latestTest.percentage}%
                      </span>
                      <span className="text-sm font-semibold text-indigo-800">
                        ({latestTest.score} / {latestTest.total_questions} right)
                      </span>
                      {latestTest.percentage !== previousTest.percentage && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${
                            latestTest.percentage > previousTest.percentage
                              ? "bg-emerald-500 text-white"
                              : "bg-amber-200 text-amber-900"
                          }`}
                        >
                          {latestTest.percentage > previousTest.percentage
                            ? `+${latestTest.percentage - previousTest.percentage}%`
                            : `${latestTest.percentage - previousTest.percentage}%`}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-indigo-700">
                      {latestTest.total_questions} questions answered
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-2xl bg-gradient-to-r from-indigo-50 via-purple-50 to-pink-50 p-4">
                  <p className="text-sm font-bold text-slate-900">
                    {getComparisonEncouragement(latestTest, previousTest).headline}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {getComparisonEncouragement(latestTest, previousTest).subtext}
                  </p>
                </div>
              </>
            ) : (
              <div className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
                <p className="text-sm font-bold text-indigo-950">
                  🎉 Great start! You completed your first recorded test with{" "}
                  <span className="underline">
                    {latestTest.score}/{latestTest.total_questions} ({latestTest.percentage}%)
                  </span>
                  .
                </p>
                <p className="mt-1 text-xs text-indigo-800">
                  {selectedSubject === "mock"
                    ? "Save one more mock test score to unlock your side-by-side comparison!"
                    : "Finish one more practice quiz to unlock your side-by-side test comparison!"}
                </p>
              </div>
            )}
          </section>

          {/* Overall Progress Summary Cards */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Overall Accuracy
              </p>
              <p className="mt-1 text-3xl font-black text-indigo-600">
                {stats.overallAccuracy}%
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {stats.totalScore} of {stats.totalQuestions} right
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Personal Best
              </p>
              <p className="mt-1 text-3xl font-black text-emerald-600">
                {stats.bestSession ? `${stats.bestSession.percentage}%` : "—"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {stats.bestSession
                  ? `${stats.bestSession.score}/${stats.bestSession.total_questions} score`
                  : ""}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Tests Completed
              </p>
              <p className="mt-1 text-3xl font-black text-slate-900">
                {stats.totalSessions}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {selectedSubject === "mock" ? "Mock papers" : "Practice sessions"}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Questions Practised
              </p>
              <p className="mt-1 text-3xl font-black text-amber-500">
                {stats.totalQuestions}
              </p>
              <p className="mt-1 text-xs text-slate-500">Total questions answered</p>
            </div>
          </section>

          {/* Accuracy Progress Chart */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  📈 Accuracy Progress Chart
                </h2>
                <p className="text-xs text-slate-500">
                  Shows your score percentage &amp; questions answered across your last{" "}
                  {chartSessions.length} sessions
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
                  80%+ Star
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-indigo-500" />
                  50–79% Good
                </span>
              </div>
            </div>

            <div className="mt-6 overflow-x-auto pb-2">
              <div className="relative flex h-56 min-w-[320px] items-end justify-around gap-2 border-b border-slate-200 px-2 pt-8">
                <div className="pointer-events-none absolute inset-x-0 top-8 border-t border-dashed border-slate-200">
                  <span className="-top-4 left-0 text-[10px] font-semibold text-slate-400">
                    100%
                  </span>
                </div>
                <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200">
                  <span className="text-[10px] font-semibold text-slate-400">
                    50%
                  </span>
                </div>

                {chartSessions.map((session, idx) => {
                  const barHeight = Math.max(session.percentage, 8);
                  const isHovered = hoveredId === session.id;
                  const barColor =
                    session.percentage >= 80
                      ? "from-emerald-400 to-teal-500"
                      : session.percentage >= 50
                      ? "from-indigo-400 to-indigo-600"
                      : "from-amber-400 to-orange-500";

                  return (
                    <div
                      key={session.id}
                      onMouseEnter={() => setHoveredId(session.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      className="group relative flex h-full flex-1 flex-col items-center justify-end"
                    >
                      <div className="mb-1.5 text-center">
                        <span className="block text-xs font-extrabold text-slate-800">
                          {session.percentage}%
                        </span>
                        <span className="block text-[10px] font-medium text-slate-500">
                          {session.score}/{session.total_questions}
                        </span>
                      </div>

                      <div
                        style={{ height: `${barHeight}%` }}
                        className={`w-full max-w-[44px] rounded-t-xl bg-gradient-to-t ${barColor} shadow-sm transition-all duration-300 ${
                          isHovered ? "scale-105 ring-2 ring-indigo-300" : ""
                        }`}
                      />

                      <div className="mt-2 text-center">
                        <span className="block text-[11px] font-bold text-slate-700">
                          #{idx + 1}
                        </span>
                        <span className="block text-[10px] text-slate-400">
                          {formatShortDate(session.created_at)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Recent Practice Sessions List */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-extrabold text-slate-900">
              {selectedSubject === "mock"
                ? "🏅 Recent Mock Tests"
                : "🏅 Recent Practice Sessions"}
            </h2>
            <div className="mt-4 divide-y divide-slate-100">
              {filteredSessions.map((session, idx) => (
                <div
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-lg">
                      {session.percentage === 100
                        ? "🏆"
                        : session.percentage >= 80
                        ? "🌟"
                        : session.percentage >= 50
                        ? "🚀"
                        : "💪"}
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">
                          {session.score} out of {session.total_questions} correct
                        </p>
                        {idx === 0 && (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-indigo-700">
                            Latest
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        {getSubjectLabel(session.subject)} •{" "}
                        {formatFullDateTime(session.created_at)}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`rounded-full px-3 py-1 text-sm font-extrabold ${
                      session.percentage >= 80
                        ? "bg-emerald-50 text-emerald-700"
                        : session.percentage >= 50
                        ? "bg-indigo-50 text-indigo-700"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {session.percentage}%
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

export default function ProgressPage() {
  return (
    <ParentGate>
      <ProgressDashboard />
    </ParentGate>
  );
}