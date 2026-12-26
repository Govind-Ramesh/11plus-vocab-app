"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useParentAuth } from "../../components/ParentAuthProvider";
import ComprehensionQuiz from "./ComprehensionQuiz";
import MathsQuiz from "./MathsQuiz";
import FillBlanksVocabQuiz from "./FillBlanksVocabQuiz";
import VerbalQuiz from "./verbalQuiz";

const SESSION_STORAGE_KEY = "11plus_vocab_quiz_session_v1";
const PRIORITY_WRONG_LIMIT = 5;

interface VocabRow {
  id: string;
  word: string;
  relation_type: "synonym" | "antonym";
  synonyms: string[];
  kid_sentence: string;
  image_prompt: string | null;
  image_url: string | null;
  wrong_count: number;
}

interface SavedQuizSession {
  deck: VocabRow[];
  currentIndex: number;
  score: number;
  answeredCount: number;
  quizFinished: boolean;
  sessionSaved: boolean;
  submitted: boolean;
  typedWord: string;
  typedSynonym: string;
  wordCorrect: boolean;
  synonymCorrect: boolean;
  nearMissSpelling: boolean;
  partialSynonymMatch: boolean;
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildPrioritizedDeck(rows: VocabRow[]): VocabRow[] {
  const normalized = rows.map((r) => ({
    ...r,
    relation_type: r.relation_type === "antonym" ? "antonym" : "synonym",
    wrong_count: r.wrong_count ?? 0,
  })) as VocabRow[];

  const wronglyAnswered = normalized
    .filter((r) => r.wrong_count > 0)
    .sort((a, b) => b.wrong_count - a.wrong_count);

  const topWrong = wronglyAnswered.slice(0, PRIORITY_WRONG_LIMIT);
  const topWrongIds = new Set(topWrong.map((r) => r.id));
  const remainingWords = normalized.filter((r) => !topWrongIds.has(r.id));

  return [...shuffleArray(topWrong), ...shuffleArray(remainingWords)];
}

function levenshteinDistance(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array(b.length + 1).fill(0)
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function getMotivationalResult(score: number, answered: number) {
  if (answered === 0) {
    return {
      badge: "🌱",
      stars: 0,
      title: "Ready When You Are!",
      message:
        "You stopped before answering any words. Close this card whenever you're ready to jump in!",
      bannerClass: "from-slate-500 to-slate-600",
    };
  }

  const pct = Math.round((score / answered) * 100);

  if (pct === 100) {
    return {
      badge: "🏆",
      stars: 5,
      title: "11+ Vocabulary Legend!",
      message:
        "Unstoppable! Every single spelling and word meaning was spot on. Future grammar school champion in the making!",
      bannerClass: "from-amber-400 via-orange-500 to-pink-500",
    };
  }
  if (pct >= 80) {
    return {
      badge: "🌟",
      stars: 4,
      title: "Superstar Effort!",
      message:
        "Amazing work! Your 11+ word power is seriously strong—just a tiny step away from perfection!",
      bannerClass: "from-indigo-500 via-purple-500 to-pink-500",
    };
  }
  if (pct >= 50) {
    return {
      badge: "🚀",
      stars: 3,
      title: "Great Progress!",
      message:
        "You're building real momentum! Every tricky word you practise today makes exam day much easier.",
      bannerClass: "from-sky-500 to-indigo-600",
    };
  }
  return {
    badge: "💪",
    stars: 2,
    title: "Awesome Brain Workout!",
    message:
      "11+ words are meant to be tough—that's how your brain grows! Take another spin and watch your score climb.",
    bannerClass: "from-emerald-500 to-teal-600",
  };
}

function HighlightedSentence({
  sentence,
  targetWord,
}: {
  sentence: string;
  targetWord: string;
}) {
  const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = sentence.split(new RegExp(`(${escaped}\\w*)`, "gi"));

  return (
    <p className="text-lg leading-relaxed text-slate-800">
      {parts.map((part, idx) =>
        part.toLowerCase().startsWith(targetWord.toLowerCase()) ? (
          <mark
            key={idx}
            className="rounded bg-amber-200/80 px-1.5 py-0.5 font-bold text-slate-900"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </p>
  );
}

export default function QuizPage() {
  const { isParent } = useParentAuth();
  const [quizMode, setQuizMode] = useState<
    "vocab" | "fillblanks" | "comprehension" | "maths" | "verbal"
  >("vocab");

  const [deck, setDeck] = useState<VocabRow[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [restoredSession, setRestoredSession] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [typedWord, setTypedWord] = useState("");
  const [typedSynonym, setTypedSynonym] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [wordCorrect, setWordCorrect] = useState(false);
  const [synonymCorrect, setSynonymCorrect] = useState(false);
  const [nearMissSpelling, setNearMissSpelling] = useState(false);
  const [partialSynonymMatch, setPartialSynonymMatch] = useState(false);
  const [score, setScore] = useState(0);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [quizFinished, setQuizFinished] = useState(false);
  const [sessionSaved, setSessionSaved] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null);

  // Confirmation modal before stopping early or finishing the vocab quiz
  const [confirmAction, setConfirmAction] = useState<"stop" | "finish" | null>(
    null
  );

  const wordInputRef = useRef<HTMLInputElement>(null);
  const synonymInputRef = useRef<HTMLInputElement>(null);

  const speakWord = useCallback((text: string, rate = 0.9) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-GB";
    utterance.rate = rate;

    const voices = window.speechSynthesis.getVoices();
    const ukVoice =
      voices.find((v) => v.lang === "en-GB" && v.localService) ||
      voices.find((v) => v.lang.startsWith("en-GB"));
    if (ukVoice) {
      utterance.voice = ukVoice;
    }

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
  }, []);

  function handleSwitchMode(
    nextMode: "vocab" | "fillblanks" | "comprehension" | "maths" | "verbal"
  ) {
    if (
      nextMode !== "vocab" &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window
    ) {
      window.speechSynthesis.cancel();
    }
    setConfirmAction(null);
    setQuizMode(nextMode);
  }

  function resetQuestionState() {
    setTypedWord("");
    setTypedSynonym("");
    setSubmitted(false);
    setWordCorrect(false);
    setSynonymCorrect(false);
    setNearMissSpelling(false);
    setPartialSynonymMatch(false);
    setGeneratedImageUrl(null);
    setTimeout(() => wordInputRef.current?.focus(), 50);
  }

  async function saveSessionScore(finalScore: number, finalAnswered: number) {
    if (finalAnswered <= 0 || sessionSaved) return;

    setSessionSaved(true);
    setSaveStatus("Saving score to progress tracker...");

    try {
      const { error: insertError } = await supabase
        .from("quiz_sessions")
        .insert({
          subject: "vocab",
          score: finalScore,
          total_questions: finalAnswered,
        });

      if (insertError) throw insertError;
      setSaveStatus("✓ Saved to your Progress Tracker");
    } catch (err: unknown) {
      setSessionSaved(false);
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Could not save session score.";
      setSaveStatus(`Could not save score: ${msg}`);
    }
  }

  async function initializeQuiz(forceFresh = false) {
    setLoading(true);
    setError(null);
    setConfirmAction(null);
    try {
      let saved: SavedQuizSession | null = null;
      if (!forceFresh && typeof window !== "undefined") {
        try {
          const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as SavedQuizSession;
            if (Array.isArray(parsed.deck) && parsed.deck.length > 0) {
              saved = parsed;
            }
          }
        } catch {
          window.localStorage.removeItem(SESSION_STORAGE_KEY);
        }
      }

      const { data, error: fetchError } = await supabase
        .from("vocabulary_words")
        .select(
          "id, word, relation_type, synonyms, kid_sentence, image_prompt, image_url, wrong_count"
        );

      if (fetchError) throw fetchError;

      const latestRows = ((data || []) as Partial<VocabRow>[]).map((row) => ({
        ...(row as VocabRow),
        relation_type: row.relation_type === "antonym" ? "antonym" : "synonym",
        wrong_count: row.wrong_count ?? 0,
      })) as VocabRow[];

      if (saved && latestRows.length > 0) {
        const latestById = new Map(latestRows.map((row) => [row.id, row]));

        const syncedDeck = saved.deck
          .filter((item) => latestById.has(item.id))
          .map((item) => latestById.get(item.id)!);

        const existingIds = new Set(syncedDeck.map((item) => item.id));
        const newlyAdded = latestRows.filter((row) => !existingIds.has(row.id));
        const mergedDeck = [...syncedDeck, ...newlyAdded];

        if (mergedDeck.length > 0) {
          const safeIndex = Math.min(saved.currentIndex, mergedDeck.length - 1);
          setDeck(mergedDeck);
          setCurrentIndex(safeIndex);
          setScore(saved.score || 0);
          setAnsweredCount(saved.answeredCount || 0);
          setQuizFinished(Boolean(saved.quizFinished));
          setSessionSaved(Boolean(saved.sessionSaved));
          setSaveStatus(
            saved.sessionSaved ? "✓ Saved to your Progress Tracker" : null
          );
          setSubmitted(Boolean(saved.submitted));
          setTypedWord(saved.typedWord || "");
          setTypedSynonym(saved.typedSynonym || "");
          setWordCorrect(Boolean(saved.wordCorrect));
          setSynonymCorrect(Boolean(saved.synonymCorrect));
          setNearMissSpelling(Boolean(saved.nearMissSpelling));
          setPartialSynonymMatch(Boolean(saved.partialSynonymMatch));
          setGeneratedImageUrl(null);
          setRestoredSession(saved.answeredCount > 0 || safeIndex > 0);
          setSessionReady(true);

          if (!saved.submitted && !saved.quizFinished) {
            setTimeout(() => wordInputRef.current?.focus(), 50);
          }
          return;
        }
      }

      if (typeof window !== "undefined") {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      }

      const freshDeck = buildPrioritizedDeck(latestRows);
      setDeck(freshDeck);
      setCurrentIndex(0);
      setScore(0);
      setAnsweredCount(0);
      setQuizFinished(false);
      setSessionSaved(false);
      setSaveStatus(null);
      setRestoredSession(false);
      resetQuestionState();
      setSessionReady(true);

      if (freshDeck.length > 0) {
        setTimeout(() => speakWord(freshDeck[0].word), 150);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Could not load vocabulary words.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    initializeQuiz(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sessionReady || typeof window === "undefined") return;
    if (deck.length === 0) return;

    const snapshot: SavedQuizSession = {
      deck,
      currentIndex,
      score,
      answeredCount,
      quizFinished,
      sessionSaved,
      submitted,
      typedWord,
      typedSynonym,
      wordCorrect,
      synonymCorrect,
      nearMissSpelling,
      partialSynonymMatch,
    };

    try {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors in private browsing modes
    }
  }, [
    sessionReady,
    deck,
    currentIndex,
    score,
    answeredCount,
    quizFinished,
    sessionSaved,
    submitted,
    typedWord,
    typedSynonym,
    wordCorrect,
    synonymCorrect,
    nearMissSpelling,
    partialSynonymMatch,
  ]);

  // Allow Escape to close the confirmation pop-up
  useEffect(() => {
    if (!confirmAction) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setConfirmAction(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmAction]);

const modeSwitcher = (
    <div className="mb-6 grid w-full grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm sm:grid-cols-5">
      <button
        type="button"
        onClick={() => handleSwitchMode("vocab")}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-center text-xs font-extrabold transition sm:text-sm ${
          quizMode === "vocab"
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <span className="text-lg leading-none" aria-hidden="true">
          🔊
        </span>
        <span>Vocabulary</span>
      </button>

      <button
        type="button"
        onClick={() => handleSwitchMode("fillblanks")}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-center text-xs font-extrabold transition sm:text-sm ${
          quizMode === "fillblanks"
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <span className="text-lg leading-none" aria-hidden="true">
          🧩
        </span>
        <span>Fill Blanks</span>
      </button>

      <button
        type="button"
        onClick={() => handleSwitchMode("comprehension")}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-center text-xs font-extrabold transition sm:text-sm ${
          quizMode === "comprehension"
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <span className="text-lg leading-none" aria-hidden="true">
          📖
        </span>
        <span>Comprehension</span>
      </button>

      <button
        type="button"
        onClick={() => handleSwitchMode("maths")}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-center text-xs font-extrabold transition sm:text-sm ${
          quizMode === "maths"
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <span className="text-lg leading-none" aria-hidden="true">
          🔢
        </span>
        <span>Maths</span>
      </button>

      <button
        type="button"
        onClick={() => handleSwitchMode("verbal")}
        className={`col-span-2 flex flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-center text-xs font-extrabold transition sm:col-span-1 sm:text-sm ${
          quizMode === "verbal"
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <span className="text-lg leading-none" aria-hidden="true">
          🧠
        </span>
        <span>Verbal</span>
      </button>
    </div>
  );

if (quizMode === "fillblanks") {
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      {modeSwitcher}
      <FillBlanksVocabQuiz />
    </main>
  );
}

  if (quizMode === "comprehension") {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <ComprehensionQuiz />
      </main>
    );
  }

  if (quizMode === "maths") {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <MathsQuiz />
      </main>
    );
  }

  if (quizMode === "verbal") {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <VerbalQuiz />
      </main>
    );
  }

  const currentCard = deck[currentIndex];

  function handleFormKeyDown(e: React.KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter") return;
    const target = e.target;
    if (
      target instanceof HTMLInputElement &&
      target.type !== "submit" &&
      target.type !== "button"
    ) {
      e.preventDefault();
      if (target.id === "word-input") {
        synonymInputRef.current?.focus();
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!currentCard || submitted) return;

    const cleanTypedWord = typedWord.trim().toLowerCase();
    const targetWord = currentCard.word.trim().toLowerCase();

    const isWordRight = cleanTypedWord === targetWord;
    const isClose =
      !isWordRight &&
      cleanTypedWord.length > 0 &&
      levenshteinDistance(cleanTypedWord, targetWord) <= 2;

    const normalizedAccepted = currentCard.synonyms
      .flatMap((s) => s.split(/[,\/]/))
      .map((s) => s.trim().toLowerCase().replace(/^to\s+/, ""))
      .filter(Boolean);

    const typedSynList = typedSynonym
      .split(/[,\/]/)
      .map((s) => s.trim().toLowerCase().replace(/^to\s+/, ""))
      .filter(Boolean);

    const isSynRight =
      typedSynList.length > 0 &&
      typedSynList.every((syn) => normalizedAccepted.includes(syn));

    const isPartialSyn =
      !isSynRight &&
      typedSynList.length > 1 &&
      typedSynList.some((syn) => normalizedAccepted.includes(syn));

    const isFullyRight = isWordRight && isSynRight;
    const currentWrongCount = currentCard.wrong_count ?? 0;
    const updatedWrongCount = isFullyRight
      ? Math.max(0, currentWrongCount - 1)
      : currentWrongCount + 1;

    setWordCorrect(isWordRight);
    setNearMissSpelling(isClose);
    setSynonymCorrect(isSynRight);
    setPartialSynonymMatch(isPartialSyn);
    setSubmitted(true);
    setAnsweredCount((prev) => prev + 1);

    if (isFullyRight) {
      setScore((prev) => prev + 1);
    }

    setDeck((prev) =>
      prev.map((item, idx) =>
        idx === currentIndex ? { ...item, wrong_count: updatedWrongCount } : item
      )
    );

    if (updatedWrongCount !== currentWrongCount) {
      supabase
        .rpc("record_vocab_attempt", {
          p_word_id: currentCard.id,
          p_is_correct: isFullyRight,
        })
        .then(({ error: rpcError }) => {
          if (rpcError) {
            console.error("Failed to update wrong_count:", rpcError.message);
          }
        });
    }

    if (!currentCard.image_url && currentCard.image_prompt) {
      try {
        const res = await fetch("/api/generate-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            word: currentCard.word,
            image_prompt: currentCard.image_prompt,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.image_url) {
            setGeneratedImageUrl(data.image_url);
            setDeck((prev) =>
              prev.map((item, idx) =>
                idx === currentIndex ? { ...item, image_url: data.image_url } : item
              )
            );
          }
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  function handleNext() {
    setRestoredSession(false);
    const nextIdx = currentIndex + 1;
    if (nextIdx >= deck.length) {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setConfirmAction("finish");
    } else {
      setCurrentIndex(nextIdx);
      resetQuestionState();
      speakWord(deck[nextIdx].word);
    }
  }

  function handleStopQuiz() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setConfirmAction("stop");
  }

  function executeFinishQuiz() {
    setConfirmAction(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setQuizFinished(true);
    saveSessionScore(score, answeredCount);
  }

  function handleCloseScoreCard() {
    setConfirmAction(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
    setRestoredSession(false);
    initializeQuiz(true);
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <div className="flex min-h-[40vh] items-center justify-center">
          <p className="text-base font-medium text-slate-600">
            Loading your 11+ word deck...
          </p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      </main>
    );
  }

  if (deck.length === 0) {
    return (
      <main className="mx-auto max-w-4xl p-4 text-center sm:p-8">
        {modeSwitcher}
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">No vocabulary words yet</h1>
          <p className="mt-2 text-sm text-slate-600">
            {isParent
              ? "Upload a notebook photo or word list first, or switch to Comprehension or Maths above!"
              : "Ask a parent to add vocabulary words, or switch to Comprehension or Maths above!"}
          </p>
          {isParent && (
            <Link
              href="/upload"
              className="mt-5 inline-block rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Go to Upload Page
            </Link>
          )}
        </div>
      </main>
    );
  }

  if (quizFinished) {
    const percentage =
      answeredCount > 0 ? Math.round((score / answeredCount) * 100) : 0;
    const result = getMotivationalResult(score, answeredCount);
    const completedAll = answeredCount >= deck.length;

    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        {modeSwitcher}
        <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg">
          <button
            type="button"
            onClick={handleCloseScoreCard}
            aria-label="Close card and reset quiz"
            title="Close & Start New Quiz"
            className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-lg font-bold text-white backdrop-blur-sm transition hover:bg-white/40"
          >
            ✕
          </button>

          <div
            className={`bg-gradient-to-r ${
              isParent ? result.bannerClass : "from-indigo-500 via-purple-500 to-pink-500"
            } px-6 py-8 text-center text-white`}
          >
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-white/20 text-5xl shadow-inner backdrop-blur-sm">
              {isParent ? result.badge : "🎉"}
            </div>
            <p className="mt-3 text-xs font-extrabold uppercase tracking-widest text-white/90">
              {completedAll ? "All Questions Completed!" : "Practice Session Complete"}
            </p>
            <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">
              {isParent ? result.title : "Brilliant Effort!"}
            </h1>
          </div>

          <div className="p-6 text-center sm:p-8">
            {isParent ? (
              <>
                {answeredCount > 0 && (
                  <div
                    className="mb-4 flex justify-center gap-1.5 text-3xl"
                    aria-label={`${result.stars} out of 5 stars`}
                  >
                    {[1, 2, 3, 4, 5].map((starNum) => (
                      <span
                        key={starNum}
                        className={
                          starNum <= result.stars ? "text-amber-400" : "text-slate-200"
                        }
                      >
                        ★
                      </span>
                    ))}
                  </div>
                )}

                <div className="mx-auto inline-flex flex-col items-center rounded-2xl border-2 border-indigo-100 bg-indigo-50/70 px-8 py-4">
                  <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                    Your Final Score
                  </span>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-4xl font-black text-slate-900">
                      {score} / {answeredCount}
                    </span>
                    {answeredCount > 0 && (
                      <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-sm font-bold text-white">
                        {percentage}%
                      </span>
                    )}
                  </div>
                  <span className="mt-1 text-xs text-slate-500">
                    Answered {answeredCount} of {deck.length} available words
                  </span>
                </div>

                {saveStatus && (
                  <p className="mt-3 text-xs font-semibold text-emerald-700">
                    {saveStatus}
                  </p>
                )}

                <p className="mx-auto mt-4 max-w-md text-base leading-relaxed text-slate-700">
                  {result.message}
                </p>
              </>
            ) : (
              <p className="mx-auto mt-2 max-w-md text-base leading-relaxed text-slate-700">
                Awesome job practising your 11+ vocabulary words! Every round builds
                stronger spelling and word power.
              </p>
            )}

            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handleCloseScoreCard}
                className="rounded-xl bg-indigo-600 px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Close &amp; Start Fresh Quiz
              </button>
              {isParent && (
                <Link
                  href="/progress"
                  onClick={() => {
                    if (typeof window !== "undefined") {
                      window.localStorage.removeItem(SESSION_STORAGE_KEY);
                    }
                  }}
                  className="rounded-xl border border-indigo-200 bg-indigo-50 px-6 py-3.5 text-base font-bold text-indigo-700 transition hover:bg-indigo-100"
                >
                  View My Progress 📈
                </Link>
              )}
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isAntonym = currentCard.relation_type === "antonym";
  const relationLabel = isAntonym ? "Antonym" : "Synonym";
  const relationLower = isAntonym ? "antonym" : "synonym";
  const activeImageUrl = generatedImageUrl || currentCard.image_url;
  const remainingWords = Math.max(0, deck.length - answeredCount);
  const hasUncheckedDraft =
    !submitted &&
    (typedWord.trim().length > 0 || typedSynonym.trim().length > 0);

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      {modeSwitcher}

      {/* Progress, Score (Parent Only) & Stop Test Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-slate-600">
        <div className="flex items-center gap-2">
          <span>
            Word {currentIndex + 1} of {deck.length}
          </span>
          {restoredSession && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
              Session resumed
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isParent && (
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-indigo-700">
              Score: {score} / {answeredCount}
            </span>
          )}

          <button
            type="button"
            onClick={handleStopQuiz}
            className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
            title={isParent ? "Stop the quiz now and view score" : "Finish practice session"}
          >
            {isParent ? "⏹ Stop & See Score" : "⏹ Finish Practice"}
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mb-6 h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full bg-indigo-600 transition-all duration-300"
          style={{ width: `${((currentIndex + 1) / deck.length) * 100}%` }}
        />
      </div>

      {/* Audio Prompt Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col items-center gap-1.5">
          <p className="text-center text-xs font-bold uppercase tracking-wider text-slate-400">
            11+ Audio Spelling &amp; {relationLabel} Challenge
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span
              className={`rounded-full border px-3 py-0.5 text-xs font-bold ${
                isAntonym
                  ? "border-amber-300 bg-amber-100 text-amber-900"
                  : "border-indigo-200 bg-indigo-50 text-indigo-700"
              }`}
            >
              {isAntonym ? "× Antonym (Opposite)" : "≈ Synonym (Similar Meaning)"}
            </span>

            {currentCard.wrong_count > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-0.5 text-xs font-bold text-amber-800">
                🎯 Tricky Word Review • Missed {currentCard.wrong_count}{" "}
                {currentCard.wrong_count === 1 ? "time" : "times"}
              </span>
            )}
          </div>
        </div>

        {/* Center Listen Controls */}
        <div className="mt-5 flex flex-col items-center justify-center">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => speakWord(currentCard.word, 0.9)}
              className={`flex items-center gap-2.5 rounded-2xl px-7 py-4 text-lg font-bold text-white shadow-md transition ${
                isSpeaking
                  ? "scale-95 bg-indigo-500 ring-4 ring-indigo-200"
                  : "bg-indigo-600 hover:bg-indigo-700 active:scale-95"
              }`}
            >
              <span className="text-2xl" aria-hidden="true">
                🔊
              </span>
              <span>{isSpeaking ? "Listening..." : "Listen to Word"}</span>
            </button>

            <button
              type="button"
              onClick={() => speakWord(currentCard.word, 0.6)}
              className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 active:scale-95"
              title="Hear the word pronounced slowly"
            >
              🐢 Slowly
            </button>
          </div>

          <p className="mt-2.5 text-xs text-slate-500">
            Tap to hear the word, then spell it and enter its{" "}
            {isAntonym ? "antonym (opposite)" : "synonym"} below.
          </p>
        </div>

        {/* Answer Form */}
        <form
          onSubmit={handleSubmit}
          onKeyDown={handleFormKeyDown}
          className="mt-6 space-y-4"
        >
          <div>
            <label
              htmlFor="word-input"
              className="block text-xs font-bold uppercase tracking-wide text-slate-600"
            >
              1. Spell the word you heard
            </label>
            <input
              id="word-input"
              ref={wordInputRef}
              type="text"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={submitted}
              value={typedWord}
              onChange={(e) => setTypedWord(e.target.value)}
              placeholder="Type the spelling here..."
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-base font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-50"
              required
            />
          </div>

          <div>
            <label
              htmlFor="synonym-input"
              className="block text-xs font-bold uppercase tracking-wide text-slate-600"
            >
              2. Type {isAntonym ? "an antonym / opposite" : "a synonym"} (or multiple separated by commas)
            </label>
            <input
              id="synonym-input"
              ref={synonymInputRef}
              type="text"
              autoComplete="off"
              disabled={submitted}
              value={typedSynonym}
              onChange={(e) => setTypedSynonym(e.target.value)}
              placeholder={
                isAntonym ? "e.g. praise, approval" : "e.g. preserve, save"
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-base font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-50"
              required
            />
          </div>

          {!submitted && (
            <div className="space-y-2 pt-1">
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Check Answer
              </button>
              <p className="text-center text-xs text-slate-500">
                Pressing Enter moves to the {relationLower} box and won&apos;t submit your answer.
              </p>
            </div>
          )}
        </form>

        {/* Feedback, Word Reveal, Sentence & Illustration */}
        {submitted && (
          <div className="mt-6 space-y-5 border-t border-slate-100 pt-6">
            <div className="rounded-xl bg-slate-100 py-3 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                The word was
              </p>
              <p className="mt-0.5 text-2xl font-extrabold text-slate-900">
                {currentCard.word}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                className={`rounded-xl border p-3.5 text-sm ${
                  wordCorrect
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                <p className="font-bold">
                  {wordCorrect
                    ? "✓ Word Spelling: Spot on!"
                    : nearMissSpelling
                    ? "✗ Word Spelling: Almost!"
                    : "✗ Word Spelling: Not quite"}
                </p>
                {!wordCorrect && (
                  <p className="mt-1 text-xs">
                    Correct spelling: <strong>{currentCard.word}</strong>
                  </p>
                )}
              </div>

              <div
                className={`rounded-xl border p-3.5 text-sm ${
                  synonymCorrect
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                <p className="font-bold">
                  {synonymCorrect
                    ? `✓ ${relationLabel}: Great match!`
                    : partialSynonymMatch
                    ? `✗ ${relationLabel}: One matched, but another didn't`
                    : `✗ ${relationLabel}: Try to remember`}
                </p>
                <p className="mt-1 text-xs">
                  Accepted {isAntonym ? "antonyms" : "synonyms"}:{" "}
                  <strong>{currentCard.synonyms.join(", ")}</strong>
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-indigo-50/70 p-4">
              <p className="mb-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                Example Sentence
              </p>
              <HighlightedSentence
                sentence={currentCard.kid_sentence}
                targetWord={currentCard.word}
              />
            </div>

            {activeImageUrl && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                <img
                  src={activeImageUrl}
                  alt={`Illustration for ${currentCard.word}`}
                  className="mx-auto max-h-72 w-full object-contain"
                />
              </div>
            )}

            <button
              type="button"
              onClick={handleNext}
              className="w-full rounded-xl bg-slate-900 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-slate-800"
            >
              {currentIndex + 1 >= deck.length
                ? isParent
                  ? "See Final Score →"
                  : "Finish Quiz →"
                : "Next Word →"}
            </button>
          </div>
        )}
      </div>

      {/* Confirm Stop / Finish Pop-up */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="vocab-submit-confirm-title"
          onClick={() => setConfirmAction(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {remainingWords > 0 ? (
              <>
                <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-800">
                  Wait — Stop Early?
                </span>
                <h3
                  id="vocab-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  You still have {remainingWords}{" "}
                  {remainingWords === 1 ? "word" : "words"} left!
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  {answeredCount === 0 ? (
                    <>
                      You haven&apos;t checked any words yet. If you stop now,
                      this session ends without saving a score.
                    </>
                  ) : (
                    <>
                      You&apos;ve checked <strong>{answeredCount}</strong> of{" "}
                      <strong>{deck.length}</strong> words. Stopping now ends
                      this round and saves your progress so far.
                    </>
                  )}
                </p>

                {hasUncheckedDraft && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                    Word {currentIndex + 1} has a typed answer that hasn&apos;t
                    been checked yet.
                  </div>
                )}

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={executeFinishQuiz}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    {isParent ? "Stop & See Score" : "Stop & Finish"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                  >
                    Keep Practising
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                  Ready to Finish
                </span>
                <h3
                  id="vocab-submit-confirm-title"
                  className="mt-3 text-xl font-extrabold text-slate-900"
                >
                  {isParent
                    ? "Finish quiz and view your score?"
                    : "Finish your vocabulary quiz?"}
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed all <strong>{answeredCount}</strong>{" "}
                  words in this deck. Once you finish, this round will be saved.
                </p>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    Stay &amp; Review
                  </button>
                  <button
                    type="button"
                    onClick={executeFinishQuiz}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                  >
                    {isParent ? "Yes, See Final Score ✓" : "Yes, Finish Quiz ✓"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}