import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { randomUUID } from "crypto";
import { generateWithRetry } from "../../../lib/gemini";
import { checkBotId } from "botid/server";
import type {
  VerbalOption,
  VerbalOptionGroup,
  VerbalQuestion,
  VerbalTopic,
} from "../../../lib/verbalTypes";
import {
  DETERMINISTIC_KEYS,
  allocateTopicSlots,
  generateDeterministicQuestion,
  shuffle,
} from "../../../lib/verbalGenerators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface RawGeminiItem {
  slot_index: number;
  topic_id?: string;
  topic_name?: string;
  instruction?: string;
  prompt?: string;
  select_count?: number;
  options?: VerbalOption[];
  option_groups?: VerbalOptionGroup[];
  correct_options?: string[];
  explanation?: string;
  check_meta?: {
    hidden_word?: string;
    combined_word?: string;
  };
}

const GROUP_KEYS = new Set([
  "compound-words",
  "closest-meanings",
  "opposite-meanings",
  "word-analogies",
]);

function extractJsonText(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function validateAndBuildGeminiQuestion(
  item: RawGeminiItem,
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> | null {
  const prompt = (item.prompt || "").trim();
  const instruction = (item.instruction || "").trim();
  const explanation = (item.explanation || "").trim();
  if (!prompt || !explanation) return null;

  // Reject chain-of-thought leaks / rambling explanations
  const lowerExpl = explanation.toLowerCase();
  if (
    explanation.length > 350 ||
    /\b(wait,|let me |let's re-|let's check|let's use|let's make|let's try)\b/.test(
      lowerExpl
    )
  ) {
    return null;
  }

  // For odd-two-out: every option word must actually appear in the prompt
  if (topic.generator_key === "odd-two-out" && Array.isArray(item.options)) {
    const promptLower = prompt.toLowerCase();
    const allMatch = item.options.every((o) =>
      promptLower.includes(String(o?.text || "").trim().toLowerCase())
    );
    if (!allMatch) return null;
  }

  // For hidden-four-letter: every option phrase must exist verbatim in the sentence
  if (topic.generator_key === "hidden-four-letter" && Array.isArray(item.options)) {
    const normPrompt = prompt.toLowerCase().replace(/\s+/g, " ");
    const allInSentence = item.options.every((o) =>
      normPrompt.includes(String(o?.text || "").trim().toLowerCase().replace(/\s+/g, " "))
    );
    if (!allInSentence) return null;
  }

  const isTwoGroup =
    GROUP_KEYS.has(topic.generator_key) ||
    (Array.isArray(item.option_groups) && item.option_groups.length === 2);

  if (isTwoGroup) {
    const groups = item.option_groups;
    if (!Array.isArray(groups) || groups.length !== 2) return null;
    const g1 = groups[0]?.options;
    const g2 = groups[1]?.options;
    if (!Array.isArray(g1) || g1.length !== 3) return null;
    if (!Array.isArray(g2) || g2.length !== 3) return null;

    const c1 = ["A", "B", "C"];
    const c2 = ["X", "Y", "Z"];
    const cleanG1: VerbalOption[] = g1.map((o, i) => ({
      code: c1[i],
      text: String(o?.text || "").trim(),
    }));
    const cleanG2: VerbalOption[] = g2.map((o, i) => ({
      code: c2[i],
      text: String(o?.text || "").trim(),
    }));
    if (
      cleanG1.some((o) => !o.text) ||
      cleanG2.some((o) => !o.text) ||
      new Set(cleanG1.map((o) => o.text.toLowerCase())).size < 3 ||
      new Set(cleanG2.map((o) => o.text.toLowerCase())).size < 3
    ) {
      return null;
    }

    const correct = Array.isArray(item.correct_options)
      ? item.correct_options.map((c) => c.trim().toUpperCase())
      : [];
    const pick1 = correct.find((c) => c1.includes(c));
    const pick2 = correct.find((c) => c2.includes(c));
    if (!pick1 || !pick2) return null;

    if (topic.generator_key === "compound-words") {
      const w1 = cleanG1.find((o) => o.code === pick1)!.text.toLowerCase();
      const w2 = cleanG2.find((o) => o.code === pick2)!.text.toLowerCase();
      const combined = (item.check_meta?.combined_word || "")
        .trim()
        .toLowerCase();
      if (w1.includes(" ") || w2.includes(" ")) return null;
      if (combined && combined !== w1 + w2) return null;
    }

    return {
      topic_id: topic.id,
      topic_name: topic.topic_name,
      generator_key: topic.generator_key,
      instruction:
        instruction ||
        "Choose two words, one from each group, to answer the question.",
      prompt,
      show_alphabet: Boolean(topic.show_alphabet),
      select_count: 2,
      option_groups: [
        { label: groups[0].label || "Group 1", options: cleanG1 },
        { label: groups[1].label || "Group 2", options: cleanG2 },
      ],
      correct_options: [pick1, pick2],
      explanation,
    };
  }

  // Flat 5-option questions (1-pick or Odd Two Out 2-pick)
  const expectedCount =
    topic.generator_key === "odd-two-out" || topic.select_count === 2 ? 2 : 1;
  const rawOpts = item.options;
  if (!Array.isArray(rawOpts) || rawOpts.length !== 5) return null;

  const isSpelling = topic.generator_key === "spelling-errors";
  const expectedCodes = isSpelling
    ? ["A", "B", "C", "D", "N"]
    : ["A", "B", "C", "D", "E"];

  const cleanOpts: VerbalOption[] = rawOpts.map((o, i) => ({
    code: isSpelling
      ? expectedCodes.includes(String(o?.code || "").toUpperCase())
        ? String(o.code).toUpperCase()
        : expectedCodes[i]
      : expectedCodes[i],
    text: String(o?.text || "").trim(),
  }));

  if (
    cleanOpts.some((o) => !o.text) ||
    new Set(cleanOpts.map((o) => o.text.toLowerCase())).size < 5
  ) {
    return null;
  }

  const validCodeSet = new Set(cleanOpts.map((o) => o.code));
  const correct = Array.from(
    new Set(
      (Array.isArray(item.correct_options) ? item.correct_options : [])
        .map((c) => c.trim().toUpperCase())
        .filter((c) => validCodeSet.has(c))
    )
  );
  if (correct.length !== expectedCount) return null;

  const winnerText = cleanOpts
    .find((o) => o.code === correct[0])
    ?.text.trim();

  if (
    topic.generator_key === "insert-missing-letter" ||
    topic.generator_key === "move-a-letter"
  ) {
    if (!winnerText || !/^[a-z]$/i.test(winnerText)) return null;
  }

  if (topic.generator_key === "hidden-three-letter") {
    if (!winnerText || !/^[a-z]{3}$/i.test(winnerText)) return null;
  }

  if (topic.generator_key === "hidden-four-letter") {
    const hidden = (item.check_meta?.hidden_word || "")
      .replace(/[^a-z]/gi, "")
      .toLowerCase();
    if (hidden.length !== 4 || !winnerText) return null;
    const words = winnerText.split(/\s+/);
    if (words.length !== 2) return null;
    const w1 = words[0].replace(/[^a-z]/gi, "").toLowerCase();
    const w2 = words[1].replace(/[^a-z]/gi, "").toLowerCase();
    const joined = w1 + w2;
    const idx = joined.indexOf(hidden);
    if (idx === -1 || idx >= w1.length || idx + 4 <= w1.length) return null;
  }

  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction: instruction || "Choose the best answer.",
    prompt,
    show_alphabet: Boolean(topic.show_alphabet),
    select_count: expectedCount as 1 | 2,
    options: cleanOpts,
    correct_options: correct.sort(),
    explanation,
  };
}

async function callGeminiForSlots(
  ai: GoogleGenAI,
  slots: { slotIndex: number; topic: VerbalTopic }[],
  avoidQuestions: string[]
): Promise<RawGeminiItem[]> {
  const slotList = slots.map((s) => ({
    slot_index: s.slotIndex,
    topic_name: s.topic.topic_name,
    generator_key: s.topic.generator_key,
    select_count: s.topic.select_count,
    format: GROUP_KEYS.has(s.topic.generator_key)
      ? "two_groups_A-C_and_X-Z"
      : s.topic.generator_key === "spelling-errors"
      ? "five_options_A_B_C_D_N"
      : "five_options_A-E",
    pattern_notes: s.topic.pattern_notes,
  }));

  const avoidSnippet =
    avoidQuestions.length > 0
      ? `Avoid repeating any of these recent prompts:\n${avoidQuestions
          .slice(-25)
          .map((q) => `- ${q.slice(0, 140)}`)
          .join("\n")}`
      : "";

  const systemPrompt = `You are a UK 11+ (GL Assessment) Verbal Reasoning question writer for Year 5/6 students.
Generate EXACTLY one completely original, unambiguous, British-English question per slot requested below.
Never reuse textbook or familiarisation paper questions verbatim.
Variation token: ${randomUUID()}

Return strict JSON ONLY (no markdown fences) with shape:
{ "questions": [ ... ] }

Every item must include:
- "slot_index": exact integer from the requested slot
- "instruction": short kid-friendly instruction sentence
- "prompt": the puzzle text (use clear spacing; use [?] or [___] where needed)
- "explanation": concise, accurate step-by-step explanation proving the answer
- Never think out loud in "explanation" (never write "wait", "let me check", or "let's use a simpler sentence"). Write the final clean explanation only
- "correct_options": array of winning option codes (length 1 for single-choice, length 2 for dual-choice)

Format rules by slot "format":
1) "five_options_A-E": include "options": [{"code":"A","text":"..."}, ..., {"code":"E","text":"..."}] (5 unique values).
   - For "odd-two-out": 3 words MUST clearly share a specific category/link and exactly 2 must not; "correct_options" has length 2.
   - For "insert-missing-letter": option texts must each be ONE lowercase letter (e.g. "t"). ALL FOUR words formed must be real common British-English words!
   - For "move-a-letter": option texts must each be ONE lowercase letter. Moving it from word 1 to word 2 (without rearranging either word) must produce TWO real English words! Double-check that the letter exists in word 1 and that no distractor also works.
   - For "hidden-three-letter": put the incomplete word in CAPITALS (e.g. CABE). Every option text must be a real 3-letter UPPERCASE English word. Only ONE option inserts cleanly inside the capital word to form a real sentence-fitting word!
   - For "hidden-four-letter": prompt is a single sentence. Each option text is a pair of consecutive words copied EXACTLY from that sentence. Include "check_meta": {"hidden_word": "XXXX"} proving the exact 4-letter real English word bridges the end of word 1 and start of word 2 (at least 1 letter from each word). Ensure NO other pair hides a 4-letter word!
   - For "middle-word-rule": clearly show two sets like (word1 [mid] word2)  (word3 [?] word4) where the exact same letter-position extraction rule produces BOTH middle words. Verify every letter index carefully!
   - For "word-pairs-rule": show three pairs like (word1 out1)  (word2 out2)  (word3 [?]) where the exact same letter-position extraction rule applies to all three pairs. Verify every index!
   - For "double-meaning": two pairs in brackets, e.g. (permit allow)  (rent hire). Exactly one option matches both pairs.
   - For "logic-puzzles": crisp, self-contained British-English puzzle where exactly ONE option (A-E) is uniquely true (or uniquely cannot be true). Double-check the deduction before finalising!
   - For "grammar-cloze": 1-2 sentences with [___], testing standard British-English grammar/homophones/tenses. Only ONE option is correct.
2) "five_options_A_B_C_D_N": for "spelling-errors".
   - Show the sentence split cleanly in prompt as: A: ... | B: ... | C: ... | D: ...
   - Options: A, B, C, D (repeating the exact short segment text) and N ("No mistake").
   - Either EXACTLY one spelling error exists in one segment (use British spelling!), OR all words are spelled correctly (answer "N"). Roughly 1 in 5 should be "N".
3) "two_groups_A-C_and_X-Z": include "option_groups": [
     {"label":"Group 1","options":[{"code":"A","text":"..."},{"code":"B","text":"..."},{"code":"C","text":"..."}]},
     {"label":"Group 2","options":[{"code":"X","text":"..."},{"code":"Y","text":"..."},{"code":"Z","text":"..."}]}
   ] and "correct_options": ["A"|"B"|"C", "X"|"Y"|"Z"].
   - For "compound-words": Group 1 word + Group 2 word (in that exact order) must join into ONE real English compound word. Include "check_meta": {"combined_word": "lowercasejoinedword"}. Ensure NO other pair forms a valid compound word!
   - For "closest-meanings" / "opposite-meanings" / "word-analogies": ensure only ONE pair clearly fits best.

${avoidSnippet}

Slots to generate:
${JSON.stringify(slotList, null, 2)}`;

  const response = await generateWithRetry(ai, {
    contents: systemPrompt,
    config: {
      temperature: 0.3,
      responseMimeType: "application/json",
    },
  });

  const text = response.text;
  if (!text || !text.trim()) return [];

  try {
    const parsed = JSON.parse(extractJsonText(text));
    return Array.isArray(parsed?.questions)
      ? (parsed.questions as RawGeminiItem[])
      : [];
  } catch (err) {
    console.error("Failed to parse Gemini verbal JSON:", err);
    return [];
  }
}

export async function POST(req: NextRequest) {
  const { isBot, classificationCategory } = await checkBotId();
  if (isBot) {
    console.warn("Blocked by BotID", { classificationCategory });
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Missing GEMINI_API_KEY environment variable." },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const body = await req.json();
    const rawTopics = Array.isArray(body?.topics)
      ? (body.topics as VerbalTopic[])
      : [];
    const requestedCount = Number(body?.questionCount);
    const questionCount = [10, 15, 20, 25, 30].includes(requestedCount)
  ? requestedCount
  : 20;
    const avoidQuestions = Array.isArray(body?.avoidQuestions)
      ? body.avoidQuestions
          .filter((x: unknown): x is string => typeof x === "string")
          .slice(-90)
      : [];

    if (rawTopics.length === 0) {
      return NextResponse.json(
        { error: "Select at least one verbal topic." },
        { status: 400 }
      );
    }

    const slots = allocateTopicSlots(rawTopics, questionCount);
    const results: (Omit<VerbalQuestion, "id"> | null)[] = Array(
      slots.length
    ).fill(null);
    const seenPrompts = new Set<string>();
    const geminiSlots: { slotIndex: number; topic: VerbalTopic }[] = [];

    // 1. Generate deterministic questions first
    for (let i = 0; i < slots.length; i++) {
      const topic = slots[i];
      if (DETERMINISTIC_KEYS.has(topic.generator_key)) {
        let q: Omit<VerbalQuestion, "id"> | null = null;
        for (let tries = 0; tries < 10; tries++) {
          const candidate = generateDeterministicQuestion(topic);
          if (candidate && !seenPrompts.has(candidate.prompt)) {
            q = candidate;
            break;
          }
          q = candidate;
        }
        if (q) {
          seenPrompts.add(q.prompt);
          results[i] = q;
        }
      } else {
        geminiSlots.push({ slotIndex: i, topic });
      }
    }

    // 2. Generate Gemini questions + 1 retry pass for any rejected slot
    if (geminiSlots.length > 0) {
      const firstBatch = await callGeminiForSlots(
        ai,
        geminiSlots,
        avoidQuestions
      );
      for (const item of firstBatch) {
        const idx = Number(item?.slot_index);
        if (
          Number.isInteger(idx) &&
          idx >= 0 &&
          idx < slots.length &&
          !results[idx]
        ) {
          const validated = validateAndBuildGeminiQuestion(item, slots[idx]);
          if (validated) {
            results[idx] = validated;
          }
        }
      }

      const missingSlots = geminiSlots.filter((s) => !results[s.slotIndex]);
      if (missingSlots.length > 0) {
        const retryBatch = await callGeminiForSlots(ai, missingSlots, [
          ...avoidQuestions,
          ...results
            .filter((r): r is Omit<VerbalQuestion, "id"> => r !== null)
            .map((r) => r.prompt),
        ]);
        for (const item of retryBatch) {
          const idx = Number(item?.slot_index);
          if (
            Number.isInteger(idx) &&
            idx >= 0 &&
            idx < slots.length &&
            !results[idx]
          ) {
            const validated = validateAndBuildGeminiQuestion(item, slots[idx]);
            if (validated) results[idx] = validated;
          }
        }
      }
    }

    const finalQuestions: VerbalQuestion[] = shuffle(
      results.filter((q): q is Omit<VerbalQuestion, "id"> => q !== null)
    ).map((q, idx) => ({
      ...q,
      id: `vq_${Date.now()}_${idx}`,
    }));

    if (finalQuestions.length === 0) {
      return NextResponse.json(
        {
          error:
            "Could not generate valid verbal questions. Please try again.",
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        paper: {
          paper_title: `11+ Verbal Reasoning Practice (${finalQuestions.length} Qs)`,
          questions: finalQuestions,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err: unknown) {
    console.error("Verbal paper generation error:", err);
    const msg =
      err instanceof Error ? err.message : "Failed to generate verbal paper.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}