import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { randomUUID } from "crypto";
import { generateWithRetry } from "../../../lib/gemini";
import { checkBotId } from "botid/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface TopicInput {
  id: string;
  topic_name: string;
  category: string;
  pattern_notes: string;
  wrong_count: number;
}

const mathsPaperSchema = {
  type: Type.OBJECT,
  properties: {
    paper_title: {
      type: Type.STRING,
      description:
        "Short varied title for this specific practice paper (include a drill style or set label).",
    },
    questions: {
      type: Type.ARRAY,
      description: "List of newly generated, unique 11+ maths questions.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "Unique question ID like q1, q2, q3...",
          },
          topic_id: {
            type: Type.STRING,
            description:
              "The exact 'id' of the matching topic from the provided topic list (or 'custom' if from an uploaded file).",
          },
          topic_name: {
            type: Type.STRING,
            description: "Name of the maths topic being tested.",
          },
          section_label: {
            type: Type.STRING,
            description:
              "Short section tag describing the difficulty or question style.",
          },
          prompt: {
            type: Type.STRING,
            description:
              "The maths question using clean Unicode symbols (×, ÷, −, ², □) and 'a/b' for fractions.",
          },
          hint: {
            type: Type.STRING,
            description:
              "Short 1-sentence method tip (without giving away the final number).",
          },
          step_by_step: {
            type: Type.STRING,
            description:
              "Clear, concise step-by-step working for a 10-year-old. Do NOT think out loud, write 'wait', 'let me check', or revise the question.",
          },
          correct_answer: {
            type: Type.STRING,
            description:
              "The exact final answer matching step_by_step, as a plain integer, decimal, or simplest-form 'a/b' fraction.",
          },
        },
        required: [
          "id",
          "topic_id",
          "topic_name",
          "section_label",
          "prompt",
          "hint",
          "correct_answer",
          "step_by_step",
        ],
      },
    },
  },
  required: ["paper_title", "questions"],
};

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildVariationCue(): string {
  const denominatorPool = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const basePool = [3, 4, 5, 6, 7, 8, 9, 11, 12];
  const bandPool = [
    "favour numbers ending in 3, 4, 6, 7, 8, or 9 rather than round tens",
    "mix medium two-digit numbers with occasional larger three-digit values",
    "use fresh prime-factor and odd/even combinations rather than textbook multiples",
    "vary question structures across direct calculations, reverse missing-box sums, and short word problems",
  ];

  const pickedDens = shuffleArray(denominatorPool).slice(0, 4).join(", ");
  const pickedBases = shuffleArray(basePool).slice(0, 3).join(", ");
  const pickedBand = bandPool[Math.floor(Math.random() * bandPool.length)];
  const randomRangeMin = 15 + Math.floor(Math.random() * 40);
  const randomRangeMax = 140 + Math.floor(Math.random() * 350);

  return [
    `Variation token: ${randomUUID()}`,
    `Number style: ${pickedBand}.`,
    `Preferred starting range for arithmetic terms: roughly ${randomRangeMin}–${randomRangeMax} (scaled down where needed for clean mental division, fractions, or squares).`,
    `If Fractions are included, draw denominators mainly from: ${pickedDens}.`,
    `If Squares or BODMAS with powers are included, draw squared bases mainly from: ${pickedBases}.`,
  ].join("\n        ");
}

function sanitizeAvoidList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
    .map((q) => q.trim().slice(0, 180))
    .slice(-90);
}

function cleanJson(rawText: string | undefined) {
  if (!rawText || !rawText.trim()) {
    throw new Error("Gemini returned an empty response.");
  }
  return JSON.parse(
    rawText
      .replace(/^```json\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim()
  );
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
    const contentType = req.headers.get("content-type") || "";
    const variationCue = buildVariationCue();
    let generatedData;

    // Optional: Upload a sample trainer worksheet to generate a fresh paper matching its style
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const questionCount = Math.min(
        20,
        Math.max(5, Number(formData.get("questionCount")) || 12)
      );

      let avoidQuestions: string[] = [];
      const rawAvoid = formData.get("avoidQuestions");
      if (typeof rawAvoid === "string" && rawAvoid.trim()) {
        try {
          avoidQuestions = sanitizeAvoidList(JSON.parse(rawAvoid));
        } catch {
          avoidQuestions = [];
        }
      }

      if (!file) {
        return NextResponse.json(
          { error: "No sample file uploaded." },
          { status: 400 }
        );
      }

      const bytes = await file.arrayBuffer();
      const base64Data = Buffer.from(bytes).toString("base64");

      const avoidBlock =
        avoidQuestions.length > 0
          ? `\n        Do NOT repeat or closely imitate any of these recently asked questions:\n        ${avoidQuestions
              .map((q) => `- ${q}`)
              .join("\n        ")}`
          : "";

      const filePrompt = `
        You are an expert UK 11+ Mathematics tutor for 10–11 year old students.
        Inspect the attached sample worksheet to understand its problem types, difficulty level, and layout (e.g., BODMAS sections, missing-box equations, fractions, ratios, column arithmetic).
        Generate a BRAND-NEW ${questionCount}-question practice paper with completely fresh numbers and new problems matching that style. Do NOT copy numbers from the worksheet.
        Use clean Unicode math symbols (×, ÷, −, ², □) and write fractions as "a/b" in simplest form for 'correct_answer'.
        Set 'topic_id' to "custom" for all questions.

        ${variationCue}${avoidBlock}
      `;

      const response = await generateWithRetry(ai, {
        contents: [
          {
            inlineData: {
              mimeType: file.type || "application/pdf",
              data: base64Data,
            },
          },
          filePrompt,
        ],
        config: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: mathsPaperSchema,
        },
      });

      generatedData = cleanJson(response.text);
    } else {
      // Generate a combined mixed-topic paper from active Supabase math_topics
      const body = await req.json();
      const topics: TopicInput[] = Array.isArray(body.topics) ? body.topics : [];
      const questionCount = Math.min(
        20,
        Math.max(5, Number(body.questionCount) || 12)
      );
      const avoidQuestions = sanitizeAvoidList(body.avoidQuestions);

      if (topics.length === 0) {
        return NextResponse.json(
          { error: "Please select at least one maths topic." },
          { status: 400 }
        );
      }

      // Shuffle topic order on every request so the model sees a fresh sequence
      const shuffledTopics = shuffleArray(topics);
      const topicSummary = shuffledTopics
        .map(
          (t) =>
            `- id: "${t.id}" | Topic: "${t.topic_name}" | Priority Weight (missed count): ${
              t.wrong_count || 0
            } | Pattern: ${t.pattern_notes}`
        )
        .join("\n");

      const avoidBlock =
        avoidQuestions.length > 0
          ? `\n        Do NOT reuse, repeat, or make minor digit tweaks to any of these recently asked questions:\n        ${avoidQuestions
              .map((q) => `- ${q}`)
              .join("\n        ")}`
          : "";

      const prompt = `
        You are an expert UK 11+ Mathematics tutor creating a brand-new ${questionCount}-question mixed practice paper for a 10–11 year old student.

        Combine ALL of the following selected topics into one well-paced paper. Give extra questions (2–3 questions) to topics with higher Priority Weight (missed count > 0), and at least 1 question to every selected topic:
        ${topicSummary}

        ${variationCue}${avoidBlock}

        Strict Rules:
        1. Every question MUST return the exact matching 'topic_id' from the list above.
        2. Every question in this paper must use completely distinct numbers and structures from the other questions and from the avoided list above.
        3. Use clean Unicode symbols: ×, ÷, −, ², and □ for missing boxes/digits (for example: two-step missing-box balancing equations, column arithmetic with one missing digit □, or equivalent ratios with one missing value □). Invent brand-new numbers each time.
        4. For BODMAS questions, include left-to-right order-of-operations traps (division or multiplication placed after subtraction/addition) and squared numbers combined with multiplication and addition/subtraction when those topics are active.
        5. Make sure every division produces a clean whole number (unless the topic is Fractions) and every fraction answer is written in simplest "a/b" form.
        6. Double-check all arithmetic so 'correct_answer' and 'step_by_step' are 100% mathematically accurate.
        7. Write 'step_by_step' cleanly with no self-corrections (never write "wait", "let me recalculate", or "let's adjust").
      `;

      const response = await generateWithRetry(ai, {
        contents: prompt,
        config: {
          temperature: 1.0,
          responseMimeType: "application/json",
          responseSchema: mathsPaperSchema,
        },
      });

      generatedData = cleanJson(response.text);
    }

    return NextResponse.json(
      { paper: generatedData },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err: unknown) {
    console.error("Maths paper generation error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to generate maths paper.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}