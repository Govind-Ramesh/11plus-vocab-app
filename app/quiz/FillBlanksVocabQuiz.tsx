"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useParentAuth } from "../../components/ParentAuthProvider";

const SESSION_STORAGE_KEY = "11plus_vocab_fill_blanks_session_v2";
const PRIORITY_WRONG_LIMIT = 5;
const MAX_BLANKS = 4;

interface VocabRow {
  id: string;
  word: string;
  relation_type: "synonym" | "antonym";
  image_url: string | null;
  wrong_count: number;
}

interface SavedFillBlanksSession {
  deck: VocabRow[];
  currentIndex: number;
  score: number;
  answeredCount: number;
  quizFinished: boolean;
  sessionSaved: boolean;
  submitted: boolean;
  isCorrect: boolean;
  revealedIndices: number[];
  typedLetters: Record<number, string>;
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function deduplicateByWord(rows: VocabRow[]): VocabRow[] {
  const byWord = new Map<string, VocabRow>();
  for (const row of rows) {
    const key = row.word.trim().toLowerCase();
    if (!key) continue;
    const existing = byWord.get(key);
    if (!existing) {
      byWord.set(key, row);
      continue;
    }
    // Keep the entry with the highest wrong_count; on tie prefer synonym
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

function buildPrioritizedDeck(rows: VocabRow[]): VocabRow[] {
  const normalized = deduplicateByWord(
    rows.map((r) => ({
      ...r,
      relation_type: r.relation_type === "antonym" ? "antonym" : "synonym",
      wrong_count: r.wrong_count ?? 0,
    }))
  );

  const wronglyAnswered = normalized
    .filter((r) => r.wrong_count > 0)
    .sort((a, b) => b.wrong_count - a.wrong_count);

  const topWrong = wronglyAnswered.slice(0, PRIORITY_WRONG_LIMIT);
  const topWrongIds = new Set(topWrong.map((r) => r.id));
  const remainingWords = normalized.filter((r) => !topWrongIds.has(r.id));

  return [...shuffleArray(topWrong), ...shuffleArray(remainingWords)];
}

function pickRevealedIndices(word: string): number[] {
  const letterIndices: number[] = [];
  for (let i = 0; i < word.length; i++) {
    if (/[a-z]/i.test(word[i])) letterIndices.push(i);
  }

  const total = letterIndices.length;
  if (total === 0) return [];

  // Hide up to half the letters, capped at MAX_BLANKS (4)
  const targetBlanks = Math.min(MAX_BLANKS, Math.max(1, Math.floor(total * 0.5)));
  const shuffled = shuffleArray(letterIndices);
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

function getEditableIndices(word: string, revealedIndices: number[]): number[] {
  const revealedSet = new Set(revealedIndices);
  const editable: number[] = [];
  for (let i = 0; i < word.length; i++) {
    if (/[a-z]/i.test(word[i]) && !revealedSet.has(i)) {
      editable.push(i);
    }
  }
  return editable;
}

function splitIntoDisplayTokens(word: string) {
  const tokens: { chars: { ch: string; index: number }[]; isSpace: boolean }[] =
    [];
  let currentChars: { ch: string; index: number }[] = [];

  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (ch === " ") {
      if (currentChars.length > 0) {
        tokens.push({ chars: currentChars, isSpace: false });
        currentChars = [];
      }
      tokens.push({ chars: [{ ch, index: i }], isSpace: true });
    } else {
      currentChars.push({ ch, index: i });
    }
  }

  if (currentChars.length > 0) {
    tokens.push({ chars: currentChars, isSpace: false });
  }
  return tokens;
}

function getMotivationalResult(score: number, answered: number) {
  if (answered === 0) {
    return {
      badge: "🌱",
      stars: 0,
      title: "Ready When You Are!",
      message:
        "You stopped before checking any words. Close this card whenever you're ready to jump in!",
      bannerClass: "from-slate-500 to-slate-600",
    };
  }

  const pct = Math.round((score / answered) * 100);

  if (pct === 100) {
    return {
      badge: "🏆",
      stars: 5,
      title: "Letter Master!",
      message:
        "Spotless! Every single missing letter was filled in accurately. Your spelling is super sharp!",
      bannerClass: "from-amber-400 via-orange-500 to-pink-500",
    };
  }
  if (pct >= 80) {
    return {
      badge: "🌟",
      stars: 4,
      title: "Superstar Effort!",
      message:
        "Brilliant work filling in the blanks! Just a tiny step away from a perfect round.",
      bannerClass: "from-indigo-500 via-purple-500 to-pink-500",
    };
  }
  if (pct >= 50) {
    return {
      badge: "🚀",
      stars: 3,
      title: "Great Progress!",
      message:
        "You're building strong spelling habits! Every tricky word you solve today sticks better for exam day.",
      bannerClass: "from-sky-500 to-indigo-600",
    };
  }
  return {
    badge: "💪",
    stars: 2,
    title: "Awesome Brain Workout!",
    message:
      "Missing-letter puzzles are great spelling practice. Try another round and watch your accuracy climb!",
    bannerClass: "from-emerald-500 to-teal-600",
  };
}

export default function FillBlanksVocabQuiz() {
  const { isParent } = useParentAuth();

  const [deck, setDeck] = useState<VocabRow[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [restoredSession, setRestoredSession] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [revealedIndices, setRevealedIndices] = useState<number[]>([]);
  const [typedLetters, setTypedLetters] = useState<Record<number, string>>({});
  const [incompleteWarning, setIncompleteWarning] = useState(false);

  const [submitted, setSubmitted] = useState(false);
  const [isCorrect, setIsCorrect] = useState(false);
  const [score, setScore] = useState(0);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [quizFinished, setQuizFinished] = useState(false);
  const [sessionSaved, setSessionSaved] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<"stop" | "finish" | null>(
    null
  );

  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  function focusFirstEmptySlot(
    word: string,
    revealed: number[],
    letters: Record<number, string> = {}
  ) {
    setTimeout(() => {
      const editable = getEditableIndices(word, revealed);
      const firstEmpty = editable.find((idx) => !(letters[idx] || "").trim());
      if (firstEmpty !== undefined) {
        inputRefs.current[firstEmpty]?.focus();
      }
    }, 50);
  }

  function setupCard(word: string) {
    const revealed = pickRevealedIndices(word);
    setRevealedIndices(revealed);
    setTypedLetters({});
    setIncompleteWarning(false);
    setSubmitted(false);
    setIsCorrect(false);
    focusFirstEmptySlot(word, revealed, {});
  }

  async function saveSessionScore(finalScore: number, finalAnswered: number) {
    if (finalAnswered <= 0 || sessionSaved) return;

    setSessionSaved(true);
    setSaveStatus("Saving score under Vocabulary progress...");

    try {
      const { error: insertError } = await supabase
        .from("quiz_sessions")
        .insert({
          subject: "vocab",
          score: finalScore,
          total_questions: finalAnswered,
        });

      if (insertError) throw insertError;
      setSaveStatus("✓ Saved under Vocabulary in your Progress Tracker");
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
      let saved: SavedFillBlanksSession | null = null;
      if (!forceFresh && typeof window !== "undefined") {
        try {
          const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as SavedFillBlanksSession;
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
        .select("id, word, relation_type, image_url, wrong_count");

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

        const existingWords = new Set(
          syncedDeck.map((item) => item.word.trim().toLowerCase())
        );
        const newlyAdded = deduplicateByWord(
          latestRows.filter(
            (row) => !existingWords.has(row.word.trim().toLowerCase())
          )
        );
        const mergedDeck = [...syncedDeck, ...newlyAdded];

        if (mergedDeck.length > 0) {
          const safeIndex = Math.min(saved.currentIndex, mergedDeck.length - 1);
          const activeWord = mergedDeck[safeIndex].word;
          const restoredRevealed = Array.isArray(saved.revealedIndices)
            ? saved.revealedIndices
            : pickRevealedIndices(activeWord);
          const restoredLetters = saved.typedLetters || {};

          setDeck(mergedDeck);
          setCurrentIndex(safeIndex);
          setScore(saved.score || 0);
          setAnsweredCount(saved.answeredCount || 0);
          setQuizFinished(Boolean(saved.quizFinished));
          setSessionSaved(Boolean(saved.sessionSaved));
          setSaveStatus(
            saved.sessionSaved
              ? "✓ Saved under Vocabulary in your Progress Tracker"
              : null
          );
          setSubmitted(Boolean(saved.submitted));
          setIsCorrect(Boolean(saved.isCorrect));
          setRevealedIndices(restoredRevealed);
          setTypedLetters(restoredLetters);
          setIncompleteWarning(false);
          setRestoredSession(saved.answeredCount > 0 || safeIndex > 0);
          setSessionReady(true);

          if (!saved.submitted && !saved.quizFinished) {
            focusFirstEmptySlot(activeWord, restoredRevealed, restoredLetters);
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

      if (freshDeck.length > 0) {
        setupCard(freshDeck[0].word);
      } else {
        setRevealedIndices([]);
        setTypedLetters({});
        setSubmitted(false);
        setIsCorrect(false);
      }

      setSessionReady(true);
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

    const snapshot: SavedFillBlanksSession = {
      deck,
      currentIndex,
      score,
      answeredCount,
      quizFinished,
      sessionSaved,
      submitted,
      isCorrect,
      revealedIndices,
      typedLetters,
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
    isCorrect,
    revealedIndices,
    typedLetters,
  ]);

  useEffect(() => {
    if (!confirmAction) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setConfirmAction(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmAction]);

  const currentCard = deck[currentIndex];

  function handleSlotChange(charIndex: number, rawValue: string) {
    if (submitted || !currentCard) return;
    const cleaned = rawValue.replace(/[^a-zA-Z]/g, "");
    const editable = getEditableIndices(currentCard.word, revealedIndices);
    const pos = editable.indexOf(charIndex);

    setIncompleteWarning(false);

    if (!cleaned) {
      setTypedLetters((prev) => {
        const copy = { ...prev };
        delete copy[charIndex];
        return copy;
      });
      return;
    }

    const ch = cleaned.slice(-1).toLowerCase();
    setTypedLetters((prev) => ({ ...prev, [charIndex]: ch }));

    if (pos !== -1 && pos + 1 < editable.length) {
      inputRefs.current[editable[pos + 1]]?.focus();
    }
  }

  function handleSlotKeyDown(
    e: React.KeyboardEvent<HTMLInputElement>,
    charIndex: number
  ) {
    if (submitted || !currentCard) return;
    const editable = getEditableIndices(currentCard.word, revealedIndices);
    const pos = editable.indexOf(charIndex);
    if (pos === -1) return;

    if (e.key === "Backspace") {
      if (!typedLetters[charIndex] && pos > 0) {
        e.preventDefault();
        const prevIdx = editable[pos - 1];
        setTypedLetters((prev) => {
          const copy = { ...prev };
          delete copy[prevIdx];
          return copy;
        });
        inputRefs.current[prevIdx]?.focus();
      }
      return;
    }

    if (e.key === "ArrowLeft" && pos > 0) {
      e.preventDefault();
      inputRefs.current[editable[pos - 1]]?.focus();
      return;
    }

    if (e.key === "ArrowRight" && pos + 1 < editable.length) {
      e.preventDefault();
      inputRefs.current[editable[pos + 1]]?.focus();
      return;
    }

    if (e.key === "Enter") {
      const firstEmpty = editable.find(
        (idx) => !(typedLetters[idx] || "").trim()
      );
      if (firstEmpty !== undefined) {
        e.preventDefault();
        setIncompleteWarning(true);
        inputRefs.current[firstEmpty]?.focus();
      }
    }
  }

  function handleSlotPaste(
    e: React.ClipboardEvent<HTMLInputElement>,
    startCharIndex: number
  ) {
    if (submitted || !currentCard) return;
    const pasted = e.clipboardData
      .getData("text")
      .replace(/[^a-zA-Z]/g, "")
      .toLowerCase();
    if (!pasted) return;
    e.preventDefault();

    const editable = getEditableIndices(currentCard.word, revealedIndices);
    const startPos = editable.indexOf(startCharIndex);
    if (startPos === -1) return;

    const nextLetters = { ...typedLetters };
    let cursor = startPos;
    for (let i = 0; i < pasted.length && cursor < editable.length; i++) {
      nextLetters[editable[cursor]] = pasted[i];
      cursor++;
    }
    setTypedLetters(nextLetters);
    setIncompleteWarning(false);

    const focusIdx = editable[Math.min(cursor, editable.length - 1)];
    inputRefs.current[focusIdx]?.focus();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!currentCard || submitted) return;

    const editable = getEditableIndices(currentCard.word, revealedIndices);
    const firstEmpty = editable.find(
      (idx) => !(typedLetters[idx] || "").trim()
    );

    if (firstEmpty !== undefined) {
      setIncompleteWarning(true);
      inputRefs.current[firstEmpty]?.focus();
      return;
    }

    const revealedSet = new Set(revealedIndices);
    const builtWord = currentCard.word
      .split("")
      .map((ch, idx) => {
        if (!/[a-z]/i.test(ch) || revealedSet.has(idx)) {
          return ch.toLowerCase();
        }
        return (typedLetters[idx] || "").toLowerCase();
      })
      .join("");

    const allRight = builtWord === currentCard.word.toLowerCase();
    const currentWrongCount = currentCard.wrong_count ?? 0;
    const updatedWrongCount = allRight
      ? Math.max(0, currentWrongCount - 1)
      : currentWrongCount + 1;

    setIsCorrect(allRight);
    setIncompleteWarning(false);
    setSubmitted(true);
    setAnsweredCount((prev) => prev + 1);
    if (allRight) {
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
          p_is_correct: allRight,
        })
        .then(({ error: rpcError }) => {
          if (rpcError) {
            console.error("Failed to update wrong_count:", rpcError.message);
          }
        });
    }
  }

  function handleNext() {
    setRestoredSession(false);
    const nextIdx = currentIndex + 1;
    if (nextIdx >= deck.length) {
      setConfirmAction("finish");
    } else {
      setCurrentIndex(nextIdx);
      setupCard(deck[nextIdx].word);
    }
  }

  function handleStopQuiz() {
    setConfirmAction("stop");
  }

  function executeFinishQuiz() {
    setConfirmAction(null);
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
      <div className="flex min-h-[40vh] items-center justify-center">
        <p className="text-base font-medium text-slate-600">
          Loading fill-in-the-blanks word deck...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (deck.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">
          No vocabulary words yet
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          {isParent
            ? "Upload a notebook photo or word list first, and those words will appear here automatically."
            : "Ask a parent to add vocabulary words first!"}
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
    );
  }

  if (quizFinished) {
    const percentage =
      answeredCount > 0 ? Math.round((score / answeredCount) * 100) : 0;
    const result = getMotivationalResult(score, answeredCount);
    const completedAll = answeredCount >= deck.length;

    return (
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
            isParent
              ? result.bannerClass
              : "from-indigo-500 via-purple-500 to-pink-500"
          } px-6 py-8 text-center text-white`}
        >
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-white/20 text-5xl shadow-inner backdrop-blur-sm">
            {isParent ? result.badge : "🎉"}
          </div>
          <p className="mt-3 text-xs font-extrabold uppercase tracking-widest text-white/90">
            {completedAll
              ? "All Words Completed!"
              : "Practice Session Complete"}
          </p>
          <h2 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">
            {isParent ? result.title : "Brilliant Effort!"}
          </h2>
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
                        starNum <= result.stars
                          ? "text-amber-400"
                          : "text-slate-200"
                      }
                    >
                      ★
                    </span>
                  ))}
                </div>
              )}

              <div className="mx-auto inline-flex flex-col items-center rounded-2xl border-2 border-indigo-100 bg-indigo-50/70 px-8 py-4">
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                  Final Score (Saved under Vocabulary)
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
                  Completed {answeredCount} of {deck.length} words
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
              Awesome job completing the missing-letter puzzles! Every round
              makes your spelling stronger.
            </p>
          )}

          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={handleCloseScoreCard}
              className="rounded-xl bg-indigo-600 px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-indigo-700"
            >
              Close &amp; Start Fresh Round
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
    );
  }

  const revealedSet = new Set(revealedIndices);
  const tokens = splitIntoDisplayTokens(currentCard.word);
  const missingCount = getEditableIndices(
    currentCard.word,
    revealedIndices
  ).length;
  const remainingWords = Math.max(0, deck.length - answeredCount);
  const hasUncheckedDraft =
    !submitted &&
    Object.values(typedLetters).some((val) => val.trim().length > 0);

  return (
    <div>
      {/* Header Progress */}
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

      {/* Main Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col items-center gap-2">
          <p className="text-center text-xs font-bold uppercase tracking-wider text-slate-400">
            11+ Fill the Missing Letters
          </p>

          {currentCard.wrong_count > 0 && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
              🎯 Tricky Word • Missed {currentCard.wrong_count}{" "}
              {currentCard.wrong_count === 1 ? "time" : "times"}
            </span>
          )}
        </div>

        {/* Letter Dash Form */}
        <form onSubmit={handleSubmit} className="mt-8">
          <p className="mb-4 text-center text-xs font-semibold text-slate-500">
            Fill in the {missingCount} missing{" "}
            {missingCount === 1 ? "letter" : "letters"}
          </p>

          <div className="flex flex-wrap items-start justify-center gap-x-2 gap-y-4">
            {tokens.map((token, tIdx) => {
              if (token.isSpace) {
                return <div key={`sp-${tIdx}`} className="w-5 sm:w-7" />;
              }

              return (
                <div
                  key={`tk-${tIdx}`}
                  className="inline-flex items-start gap-1.5 sm:gap-2"
                >
                  {token.chars.map(({ ch, index }) => {
                    const isLetter = /[a-z]/i.test(ch);
                    if (!isLetter) {
                      return (
                        <div
                          key={index}
                          className="flex h-12 w-6 items-center justify-center text-2xl font-extrabold text-slate-500 sm:h-14"
                        >
                          {ch}
                        </div>
                      );
                    }

                    const isRevealed = revealedSet.has(index);
                    if (isRevealed) {
                      return (
                        <div key={index} className="flex flex-col items-center">
                          <div className="flex h-12 w-9 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-xl font-black uppercase text-indigo-800 sm:h-14 sm:w-11 sm:text-2xl">
                            {ch}
                          </div>
                        </div>
                      );
                    }

                    const val = typedLetters[index] || "";
                    const slotRight =
                      submitted && val.toLowerCase() === ch.toLowerCase();

                    return (
                      <div key={index} className="flex flex-col items-center">
                        <input
                          ref={(el) => {
                            inputRefs.current[index] = el;
                          }}
                          type="text"
                          inputMode="text"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={submitted}
                          value={val}
                          onChange={(e) =>
                            handleSlotChange(index, e.target.value)
                          }
                          onKeyDown={(e) => handleSlotKeyDown(e, index)}
                          onPaste={(e) => handleSlotPaste(e, index)}
                          aria-label={`Letter ${index + 1} of ${
                            currentCard.word.length
                          }`}
                          className={`h-12 w-9 rounded-t-lg border-x-0 border-t-0 border-b-4 text-center text-xl font-black uppercase transition focus:outline-none sm:h-14 sm:w-11 sm:text-2xl ${
                            submitted
                              ? slotRight
                                ? "border-emerald-500 bg-emerald-50 text-emerald-900"
                                : "border-rose-500 bg-rose-50 text-rose-900"
                              : "border-indigo-400 bg-slate-50 text-slate-900 focus:border-indigo-600 focus:bg-indigo-50/60"
                          }`}
                        />
                        {submitted && !slotRight && (
                          <span className="mt-1 text-xs font-extrabold uppercase text-emerald-700">
                            {ch}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {incompleteWarning && !submitted && (
            <p className="mt-4 text-center text-xs font-bold text-amber-700">
              Fill in every dash before checking your answer!
            </p>
          )}

          {!submitted && (
            <button
              type="submit"
              className="mt-8 w-full rounded-xl bg-indigo-600 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-indigo-700"
            >
              Check Answer
            </button>
          )}
        </form>

        {/* Feedback after submitting */}
        {submitted && (
          <div className="mt-6 space-y-4 border-t border-slate-100 pt-5">
            <div
              className={`rounded-xl border p-4 text-center ${
                isCorrect
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              <p className="text-base font-extrabold">
                {isCorrect
                  ? "✓ Spot on! Every letter is right."
                  : "✗ Almost there — check the green letters above."}
              </p>
              <p className="mt-1 text-sm">
                Full word:{" "}
                <strong className="uppercase tracking-wide">
                  {currentCard.word}
                </strong>
              </p>
            </div>

            {currentCard.image_url && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                <img
                  src={currentCard.image_url}
                  alt={`Illustration for ${currentCard.word}`}
                  className="mx-auto max-h-64 w-full object-contain"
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
                  : "Finish Round →"
                : "Next Word →"}
            </button>
          </div>
        )}
      </div>

      {/* Confirm Stop / Finish Modal */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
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
                <h3 className="mt-3 text-xl font-extrabold text-slate-900">
                  You still have {remainingWords}{" "}
                  {remainingWords === 1 ? "word" : "words"} left!
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  {answeredCount === 0
                    ? "You haven't checked any words yet. Stopping now ends this round without saving a score."
                    : `You've checked ${answeredCount} of ${deck.length} words. Stopping now saves this score under Vocabulary.`}
                </p>

                {hasUncheckedDraft && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                    Word {currentIndex + 1} has typed letters that haven&apos;t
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
                <h3 className="mt-3 text-xl font-extrabold text-slate-900">
                  {isParent
                    ? "Finish round and save under Vocabulary?"
                    : "Finish your fill-the-blanks round?"}
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  You&apos;ve completed all <strong>{answeredCount}</strong>{" "}
                  words in this round.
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
                    {isParent ? "Yes, See Final Score ✓" : "Yes, Finish ✓"}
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