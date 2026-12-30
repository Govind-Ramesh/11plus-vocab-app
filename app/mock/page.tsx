"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import type { VerbalQuestion, VerbalTopic } from "../../lib/verbalTypes";

const PRIORITY_WRONG_LIMIT = 5;
const MAX_BLANKS = 4;

const MINI_COMP_COUNTS: Record<30 | 45 | 60, number> = {
  30: 4,
  45: 5,
  60: 6,
};

const COMP_GENRES = ["fiction", "non-fiction", "poetry"] as const;

interface WordRow {
  id: string;
  word: string;
  synonyms: string[];
  kid_sentence: string;
  wrong_count: number;
  relation_type: "synonym" | "antonym";
}

interface MathsQuestion {
  id: string;
  topic_name: string;
  prompt: string;
  correct_answer: string;
  step_by_step: string;
}

interface MockEnglishItem {
  id: string;
  kind: "vocab" | "fillblanks";
  prompt: string;
  maskedWord?: string;
  answer: string;
  wrongCount?: number;
}

interface ComprehensionGlossaryItem {
  term: string;
  definition: string;
}

interface ComprehensionStatement {
  text: string;
  answer: boolean;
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
  statements: ComprehensionStatement[];
  acceptable_answers: string[];
  model_answer: string;
}

interface MiniComprehension {
  title: string;
  genre: string;
  author_or_source: string;
  passage: string;
  glossary: ComprehensionGlossaryItem[];
  questions: ComprehensionQuestion[];
  total_marks: number;
}

interface MockPaper {
  total: number;
  english: MockEnglishItem[];
  comprehension: MiniComprehension;
  verbal: VerbalQuestion[];
  maths: MathsQuestion[];
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function deduplicateByWord(rows: WordRow[]): WordRow[] {
  const byWord = new Map<string, WordRow>();
  for (const row of rows) {
    const key = row.word.trim().toLowerCase();
    if (!key) continue;
    const existing = byWord.get(key);
    if (!existing) {
      byWord.set(key, row);
      continue;
    }
    if (
      row.wrong_count > existing.wrong_count ||
      (row.wrong_count === existing.wrong_count &&
        existing.relation_type === "antonym" &&
        row.relation_type === "synonym")
    ) {
      byWord.set(key, row);
    }
  }
  return Array.from(byWord.values());
}

function pickRevealedIndices(word: string): number[] {
  const letterIndices: number[] = [];
  for (let i = 0; i < word.length; i++) {
    if (/[a-z]/i.test(word[i])) letterIndices.push(i);
  }

  const total = letterIndices.length;
  if (total === 0) return [];

  // Hide up to half the letters, capped at MAX_BLANKS (4)
  const targetBlanks = Math.min(
    MAX_BLANKS,
    Math.max(1, Math.floor(total * 0.5))
  );
  const shuffled = shuffle(letterIndices);
  const blanked: number[] = [];

  // Prefer non-adjacent blanks so dashes stay spread out across the word
  for (const idx of shuffled) {
    if (blanked.length >= targetBlanks) break;
    if (!blanked.some((b) => Math.abs(b - idx) <= 1)) {
      blanked.push(idx);
    }
  }
  for (const idx of shuffled) {
    if (blanked.length >= targetBlanks) break;
    if (!blanked.includes(idx)) {
      blanked.push(idx);
    }
  }

  const blankedSet = new Set(blanked);
  return letterIndices.filter((idx) => !blankedSet.has(idx));
}

function buildMaskedWord(word: string): { masked: string; missingCount: number } {
  const revealedSet = new Set(pickRevealedIndices(word));
  let missingCount = 0;

  const masked = word
    .split("")
    .map((ch, idx) => {
      if (ch === " ") return "   ";
      if (!/[a-z]/i.test(ch)) return ch;
      if (revealedSet.has(idx)) return ch.toUpperCase();
      missingCount++;
      return "_";
    })
    .join(" ");

  return { masked, missingCount };
}

function renderPassageBlocks(passage: string) {
  return passage
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, idx) => {
      if (block.startsWith("## ")) {
        return (
          <h5
            key={`p-${idx}`}
            className="mt-4 text-sm font-extrabold text-slate-900 first:mt-0"
          >
            {block.replace(/^##\s+/, "")}
          </h5>
        );
      }
      return (
        <p
          key={`p-${idx}`}
          className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-slate-800 first:mt-0"
        >
          {block}
        </p>
      );
    });
}

function formatMcqAnswer(q: ComprehensionQuestion): string {
  const matchIdx = (q.options || []).findIndex(
    (opt) => opt.trim().toLowerCase() === (q.correct_option || "").trim().toLowerCase()
  );
  if (matchIdx >= 0) {
    return `${String.fromCharCode(65 + matchIdx)}) ${q.correct_option}`;
  }
  return q.correct_option;
}

const MOCK_HISTORY_KEY = "11plus_mock_recent_v1";
const MAX_MOCK_HISTORY = 90;

interface MockHistory {
  wordIds: string[];
  compTitles: string[];
  verbalPrompts: string[];
  mathsPrompts: string[];
}

function readMockHistory(): MockHistory {
  if (typeof window === "undefined") {
    return { wordIds: [], compTitles: [], verbalPrompts: [], mathsPrompts: [] };
  }
  try {
    const raw = window.localStorage.getItem(MOCK_HISTORY_KEY);
    if (!raw) {
      return { wordIds: [], compTitles: [], verbalPrompts: [], mathsPrompts: [] };
    }
    const parsed = JSON.parse(raw);
    return {
      wordIds: Array.isArray(parsed.wordIds) ? parsed.wordIds : [],
      compTitles: Array.isArray(parsed.compTitles) ? parsed.compTitles : [],
      verbalPrompts: Array.isArray(parsed.verbalPrompts)
        ? parsed.verbalPrompts
        : [],
      mathsPrompts: Array.isArray(parsed.mathsPrompts)
        ? parsed.mathsPrompts
        : [],
    };
  } catch {
    return { wordIds: [], compTitles: [], verbalPrompts: [], mathsPrompts: [] };
  }
}

function saveMockHistory(next: MockHistory) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      MOCK_HISTORY_KEY,
      JSON.stringify({
        wordIds: Array.from(new Set(next.wordIds)).slice(-MAX_MOCK_HISTORY),
        compTitles: Array.from(new Set(next.compTitles)).slice(-MAX_MOCK_HISTORY),
        verbalPrompts: Array.from(new Set(next.verbalPrompts)).slice(
          -MAX_MOCK_HISTORY
        ),
        mathsPrompts: Array.from(new Set(next.mathsPrompts)).slice(
          -MAX_MOCK_HISTORY
        ),
      })
    );
  } catch {
    // Ignore quota errors
  }
}

export default function MockTestPage() {
  const [questionCount, setQuestionCount] = useState<30 | 45 | 60>(30);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paper, setPaper] = useState<MockPaper | null>(null);

  // Answer reveal + Parent Google Auth (MFA) modal
  const [answersRevealed, setAnswersRevealed] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Close modal with Escape
  useEffect(() => {
    if (!showAuthModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowAuthModal(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showAuthModal]);

  async function handleGenerateMock() {
    setGenerating(true);
    setError(null);
    setAnswersRevealed(false);

    const perSection = (questionCount / 3) as 10 | 15 | 20;
    const vocabCount = Math.ceil(perSection / 2);
    const fillCount = Math.floor(perSection / 2);
    const miniCompCount = MINI_COMP_COUNTS[questionCount];
    const selectedGenre =
      COMP_GENRES[Math.floor(Math.random() * COMP_GENRES.length)];

    try {
      // 1. Load DB words, active maths topics & active verbal topics in parallel
      const [wordsRes, mathTopicsRes, verbalTopicsRes] = await Promise.all([
        supabase
          .from("vocabulary_words")
          .select("id, word, synonyms, kid_sentence, wrong_count, relation_type")
          .limit(300),
        supabase.from("math_topics").select("*").eq("is_active", true),
        supabase.from("verbal_topics").select("*").eq("is_active", true),
      ]);

      if (wordsRes.error) throw wordsRes.error;
      if (mathTopicsRes.error) throw mathTopicsRes.error;
      if (verbalTopicsRes.error) throw verbalTopicsRes.error;

      const history = readMockHistory();
      const recentWordSet = new Set(history.wordIds);

      // Filter valid rows & deduplicate by word (keeping highest wrong_count)
      const validWords = deduplicateByWord(
        ((wordsRes.data || []) as WordRow[])
          .filter(
            (w) =>
              w.word?.trim() &&
              Array.isArray(w.synonyms) &&
              w.synonyms.length > 0
          )
          .map((w) => ({
            ...w,
            relation_type:
              w.relation_type === "antonym" ? "antonym" : "synonym",
            wrong_count: w.wrong_count ?? 0,
          }))
      );

      // Always prioritise top 5 wrongly answered words first
      const topWrong = validWords
        .filter((w) => w.wrong_count > 0)
        .sort((a, b) => b.wrong_count - a.wrong_count)
        .slice(0, PRIORITY_WRONG_LIMIT);
      const topWrongIds = new Set(topWrong.map((w) => w.id));

      const remainingPool = validWords.filter((w) => !topWrongIds.has(w.id));
      const freshRemaining = shuffle(
        remainingPool.filter((w) => !recentWordSet.has(w.id))
      );
      const fallbackRemaining = shuffle(
        remainingPool.filter((w) => recentWordSet.has(w.id))
      );

      // Combine: Top 5 wrong words first, then fresh non-recent words, then fallback
      const pickedPool = [
        ...shuffle(topWrong),
        ...freshRemaining,
        ...fallbackRemaining,
      ];

      const vocabSlice = pickedPool.slice(0, vocabCount);
      const usedIds = new Set(vocabSlice.map((w) => w.id));
      const fillSlice = pickedPool
        .filter((w) => !usedIds.has(w.id))
        .slice(0, fillCount);

      const englishItems: MockEnglishItem[] = [
        ...vocabSlice.map((w, i) => {
          const isAntonym = w.relation_type === "antonym";
          const label = isAntonym
            ? "antonym (opposite)"
            : "synonym (similar meaning)";
          const cleanAnswers = w.synonyms
            .map((s) => s.trim())
            .filter(Boolean)
            .join(", ");
          return {
            id: `eng_v_${i}`,
            kind: "vocab" as const,
            prompt: `Write a ${label} for the word: "${w.word}"`,
            answer: cleanAnswers,
            wrongCount: w.wrong_count,
          };
        }),
        ...fillSlice.map((w, i) => {
          const { masked, missingCount } = buildMaskedWord(w.word);
          return {
            id: `eng_f_${i}`,
            kind: "fillblanks" as const,
            prompt: `Fill in the ${missingCount} missing ${
              missingCount === 1 ? "letter" : "letters"
            }:`,
            maskedWord: masked,
            answer: w.word.toUpperCase(),
            wrongCount: w.wrong_count,
          };
        }),
      ];

      // 2. Generate Mini Comprehension, Verbal & Maths papers on the fly in parallel
      const [compRes, verbalRes, mathsRes] = await Promise.all([
        fetch("/api/generate-comprehension", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "mini",
            genre: selectedGenre,
            questionCount: miniCompCount,
            avoidPassages: history.compTitles,
          }),
        }),
        fetch("/api/generate-verbal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            topics: (verbalTopicsRes.data || []) as VerbalTopic[],
            questionCount: perSection,
            avoidQuestions: history.verbalPrompts,
          }),
        }),
        fetch("/api/generate-maths", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            topics: mathTopicsRes.data || [],
            questionCount: perSection,
            avoidQuestions: history.mathsPrompts,
          }),
        }),
      ]);

      const compJson = await compRes.json();
      const verbalJson = await verbalRes.json();
      const mathsJson = await mathsRes.json();

      if (!compRes.ok || !compJson.item) {
        throw new Error(
          compJson.error || "Failed to generate mini comprehension section."
        );
      }
      if (!verbalRes.ok) {
        throw new Error(verbalJson.error || "Failed to generate verbal section.");
      }
      if (!mathsRes.ok) {
        throw new Error(mathsJson.error || "Failed to generate maths section.");
      }

      const rawComp = compJson.item as Partial<MiniComprehension>;
      const compItem: MiniComprehension = {
        title: rawComp.title || "Reading Passage",
        genre: rawComp.genre || selectedGenre,
        author_or_source: rawComp.author_or_source || "11+ Practice Passage",
        passage: rawComp.passage || "",
        glossary: Array.isArray(rawComp.glossary) ? rawComp.glossary : [],
        questions: Array.isArray(rawComp.questions) ? rawComp.questions : [],
        total_marks:
          typeof rawComp.total_marks === "number"
            ? rawComp.total_marks
            : Array.isArray(rawComp.questions)
            ? rawComp.questions.length
            : 0,
      };
      const verbalQuestions = (verbalJson.paper?.questions ||
        []) as VerbalQuestion[];
      const mathsQuestions = (mathsJson.paper?.questions ||
        []) as MathsQuestion[];

      const actualTotal =
        englishItems.length +
        compItem.questions.length +
        verbalQuestions.length +
        mathsQuestions.length;

      setPaper({
        total: actualTotal,
        english: englishItems,
        comprehension: compItem,
        verbal: verbalQuestions,
        maths: mathsQuestions,
      });

      saveMockHistory({
        wordIds: [
          ...history.wordIds,
          ...vocabSlice.map((w) => w.id),
          ...fillSlice.map((w) => w.id),
        ],
        compTitles: compItem.title
          ? [...history.compTitles, compItem.title]
          : history.compTitles,
        verbalPrompts: [
          ...history.verbalPrompts,
          ...verbalQuestions.map((q) => q.prompt),
        ],
        mathsPrompts: [
          ...history.mathsPrompts,
          ...mathsQuestions.map((q) => q.prompt),
        ],
      });
    } catch (err: unknown) {
      console.error("Mock generation error:", err);
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Could not create mock test.";
      setError(msg);
    } finally {
      setGenerating(false);
    }
  }

  async function handleVerifyParentAndReveal(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = mfaCode.replace(/\s+/g, "");
    if (cleanCode.length !== 6) {
      setAuthError("Enter the 6-digit code from Google Authenticator.");
      return;
    }

    setVerifying(true);
    setAuthError(null);

    try {
      const { data: factorsData, error: factorsErr } =
        await supabase.auth.mfa.listFactors();

      if (factorsErr) throw factorsErr;

      const totpFactor = factorsData?.totp?.find(
        (f) => f.status === "verified"
      );

      if (!totpFactor) {
        throw new Error(
          "No verified Google Authenticator factor found. Sign in via Parent mode first."
        );
      }

      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: totpFactor.id,
        code: cleanCode,
      });

      if (verifyErr) throw verifyErr;

      setAnswersRevealed(true);
      setShowAuthModal(false);
      setMfaCode("");
    } catch (err: unknown) {
      setAuthError(
        err instanceof Error ? err.message : "Invalid code. Please try again."
      );
    } finally {
      setVerifying(false);
    }
  }

  const sectionSize = questionCount / 3;
  const selectedCompCount = MINI_COMP_COUNTS[questionCount];
  const expectedTotal = questionCount + selectedCompCount;

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
            11+ Paper &amp; Notebook Mock
          </span>
          <h1 className="mt-2 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            Mock Exam Paper
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Write your answers in a notebook. A parent can reveal the answer key
            at the end with the 6-digit Google Authenticator code.
          </p>
        </div>

        <Link
          href="/progress"
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
        >
          ← Back to Progress
        </Link>
      </div>

      {error && (
        <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!paper ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            1. Choose Mock Paper Length
          </p>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {([30, 45, 60] as const).map((cnt) => {
              const each = cnt / 3;
              const compCnt = MINI_COMP_COUNTS[cnt];
              const totalWithComp = cnt + compCnt;
              const selected = questionCount === cnt;
              return (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setQuestionCount(cnt)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    selected
                      ? "border-indigo-600 bg-indigo-50 ring-2 ring-indigo-600/20"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <p className="text-xl font-black text-slate-900">
                    {totalWithComp} Questions
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-500">
                    {cnt === 30
                      ? "Beginner • ~35 mins"
                      : cnt === 45
                      ? "Intermediate • ~45 mins"
                      : "Exam-ready • ~55 mins"}
                  </p>
                  <p className="mt-2 text-xs font-bold text-indigo-700">
                    {each} English · {compCnt} Mini Comp · {each} Verbal ·{" "}
                    {each} Maths
                  </p>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateMock}
            className="mt-6 w-full rounded-2xl bg-indigo-600 py-4 text-base font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {generating
              ? `✨ Building ${expectedTotal}-Question Mock Paper...`
              : `📝 Create ${expectedTotal}-Question Mock Paper (${sectionSize} Each + ${selectedCompCount} Mini Comp)`}
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Paper header bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                11+ Mock Paper — {paper.total} Questions
              </h2>
              <p className="text-xs text-slate-500">
                Answer in your notebook. No input boxes on screen.
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 print:hidden"
              >
                🖨️ Print
              </button>
              <button
                type="button"
                onClick={() => {
                  setPaper(null);
                  setAnswersRevealed(false);
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 print:hidden"
              >
                New Mock Paper
              </button>
            </div>
          </div>

          {/* SECTION A: ENGLISH VOCAB & SPELLING (DB) */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <h3 className="mb-4 text-lg font-extrabold text-indigo-800">
              Section A: English — Vocabulary &amp; Spelling (
              {paper.english.length} Questions)
            </h3>
            <div className="space-y-4">
              {paper.english.map((q, idx) => (
                <div
                  key={q.id}
                  className="break-inside-avoid border-b border-slate-100 pb-4 last:border-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-800">
                      Q{idx + 1}
                    </span>
                    <p className="text-sm font-bold text-slate-900">
                      {q.prompt}
                    </p>
                    {q.wrongCount && q.wrongCount > 0 ? (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                        🎯 Tricky Word
                      </span>
                    ) : null}
                  </div>

                  {q.maskedWord && (
                    <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 font-mono text-lg font-black tracking-[0.25em] text-indigo-900 sm:text-xl">
                      {q.maskedWord}
                    </p>
                  )}

                  {answersRevealed && (
                    <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-950">
                      Answer: {q.answer}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* SECTION B: MINI COMPREHENSION */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-extrabold text-indigo-800">
                Section B: English — Mini Comprehension (
                {paper.comprehension.questions.length} Questions)
              </h3>
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold capitalize text-indigo-700">
                {paper.comprehension.genre}
              </span>
            </div>

            {/* Passage Card */}
            <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-6">
              <div className="mb-3 border-b border-slate-200 pb-2.5">
                <h4 className="text-base font-extrabold text-slate-900">
                  {paper.comprehension.title}
                </h4>
                {paper.comprehension.author_or_source && (
                  <p className="mt-0.5 text-xs font-medium text-slate-500">
                    {paper.comprehension.author_or_source}
                  </p>
                )}
              </div>

              <div>{renderPassageBlocks(paper.comprehension.passage)}</div>

              {paper.comprehension.glossary.length > 0 && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                    Glossary
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs text-amber-950">
                    {paper.comprehension.glossary.map((g, gIdx) => (
                      <li key={`gl-${gIdx}`}>
                        <strong>{g.term}:</strong> {g.definition}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Mini Comprehension Questions */}
            <div className="space-y-4">
              {paper.comprehension.questions.map((q, idx) => {
                const qNum = paper.english.length + idx + 1;
                return (
                  <div
                    key={q.id || `comp_${idx}`}
                    className="break-inside-avoid border-b border-slate-100 pb-4 last:border-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="mt-0.5 rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-800">
                        Q{qNum}
                      </span>
                      <p className="flex-1 text-sm font-bold text-slate-900">
                        {q.prompt}
                      </p>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                        {q.marks || 1} {(q.marks || 1) === 1 ? "mark" : "marks"}
                      </span>
                    </div>

                    {q.type === "mcq" && q.options?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {q.options.map((opt, optIdx) => (
                          <span
                            key={`opt-${optIdx}`}
                            className="rounded-lg bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800"
                          >
                            <strong>{String.fromCharCode(65 + optIdx)})</strong>{" "}
                            {opt}
                          </span>
                        ))}
                      </div>
                    )}

                    {q.type === "true_false" && q.statements?.length > 0 && (
                      <ul className="mt-2 space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs font-medium text-slate-800">
                        {q.statements.map((st, sIdx) => (
                          <li
                            key={`st-${sIdx}`}
                            className="flex items-start justify-between gap-3"
                          >
                            <span>
                              {sIdx + 1}. {st.text}
                            </span>
                            <span className="shrink-0 font-bold text-slate-400">
                              True / False
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {answersRevealed && (
                      <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-950">
                        {q.type === "mcq" ? (
                          <p className="font-bold">
                            Answer: {formatMcqAnswer(q)}
                          </p>
                        ) : q.type === "true_false" &&
                          q.statements?.length > 0 ? (
                          <div className="font-bold">
                            <p>Answers:</p>
                            <ul className="mt-1 space-y-0.5 font-semibold">
                              {q.statements.map((st, sIdx) => (
                                <li key={`ans-st-${sIdx}`}>
                                  {sIdx + 1}. {st.answer ? "True" : "False"}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : q.acceptable_answers?.length > 0 ? (
                          <p className="font-bold">
                            Accepted: {q.acceptable_answers.join(" / ")}
                          </p>
                        ) : null}
                        {q.model_answer && (
                          <p className="mt-1 text-[11px]">{q.model_answer}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION C: VERBAL REASONING */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <h3 className="mb-4 text-lg font-extrabold text-indigo-800">
              Section C: Verbal Reasoning ({paper.verbal.length} Questions)
            </h3>
            <div className="space-y-5">
              {paper.verbal.map((q, idx) => {
                const qNum =
                  paper.english.length +
                  paper.comprehension.questions.length +
                  idx +
                  1;
                return (
                  <div
                    key={q.id}
                    className="break-inside-avoid border-b border-slate-100 pb-4 last:border-0 last:pb-0"
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-800">
                        Q{qNum}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {q.topic_name}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">{q.instruction}</p>
                    <p className="mt-1 whitespace-pre-line font-mono text-sm font-bold text-slate-900 sm:text-base">
                      {q.prompt}
                    </p>

                    {q.option_groups ? (
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {q.option_groups.map((g) => (
                          <div
                            key={g.label}
                            className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800"
                          >
                            <span className="font-extrabold text-slate-500">
                              {g.label}:{" "}
                            </span>
                            {g.options
                              .map((o) => `${o.code}) ${o.text}`)
                              .join("   ")}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(q.options || []).map((o) => (
                          <span
                            key={o.code}
                            className="rounded-lg bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800"
                          >
                            <strong>{o.code})</strong> {o.text}
                          </span>
                        ))}
                      </div>
                    )}

                    {answersRevealed && (
                      <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-950">
                        <p className="font-bold">
                          Answer: {q.correct_options.join(" & ")}
                        </p>
                        <p className="mt-1 text-[11px]">{q.explanation}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION D: MATHS */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <h3 className="mb-4 text-lg font-extrabold text-indigo-800">
              Section D: Mathematics ({paper.maths.length} Questions)
            </h3>
            <div className="space-y-4">
              {paper.maths.map((q, idx) => {
                const qNum =
                  paper.english.length +
                  paper.comprehension.questions.length +
                  paper.verbal.length +
                  idx +
                  1;
                return (
                  <div
                    key={q.id}
                    className="break-inside-avoid border-b border-slate-100 pb-4 last:border-0 last:pb-0"
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-800">
                        Q{qNum}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {q.topic_name}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 sm:text-base">
                      {q.prompt}
                    </p>
                    {answersRevealed && (
                      <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-950">
                        <p className="font-bold">Answer: {q.correct_answer}</p>
                        <p className="mt-1 text-[11px]">{q.step_by_step}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Reveal Answers Button */}
          {!answersRevealed && (
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setMfaCode("");
                setShowAuthModal(true);
              }}
              className="w-full rounded-2xl bg-slate-900 py-4 text-base font-extrabold text-white shadow-md transition hover:bg-slate-800 print:hidden"
            >
              🔒 Reveal Answers (Parent Only)
            </button>
          )}
        </div>
      )}

      {/* Parent MFA Confirmation Popup */}
      {showAuthModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowAuthModal(false)}
        >
          <form
            onSubmit={handleVerifyParentAndReveal}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-800">
              Parent Verification
            </span>
            <h3 className="mt-3 text-xl font-extrabold text-slate-900">
              Reveal the Answer Key?
            </h3>
            <p className="mt-1.5 text-sm text-slate-600">
              Confirm you are the parent by entering the current 6-digit code
              from <strong>Google Authenticator</strong>.
            </p>

            <input
              type="text"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className="mt-4 w-full rounded-xl border border-slate-300 px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.35em] text-slate-900 focus:border-indigo-500 focus:outline-none"
            />

            {authError && (
              <p className="mt-2.5 text-xs font-bold text-rose-600">
                {authError}
              </p>
            )}

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={verifying}
                className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {verifying ? "Checking..." : "Unlock Answers"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}