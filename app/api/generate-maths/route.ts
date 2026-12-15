import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { generateWithRetry } from "../../../lib/gemini";

export const runtime = "nodejs";
export const maxDuration = 60;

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
      description: "Short title for the practice paper, e.g., '11+ Mixed Arithmetic & BODMAS Drill'",
    },
    questions: {
      type: Type.ARRAY,
      description: "List of generated 11+ maths questions.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "Unique question ID like q1, q2, q3...",
          },
          topic_id: {
            type: Type.STRING,
            description: "The exact 'id' of the matching topic from the provided topic list (or 'custom' if from an uploaded file).",
          },
          topic_name: {
            type: Type.STRING,
            description: "Name of the maths topic being tested.",
          },
          section_label: {
            type: Type.STRING,
            description: "Short tag like 'Quick-Fire Arithmetic', 'Section B: Brackets', or 'Section D: Challenge'.",
          },
          prompt: {
            type: Type.STRING,
            description:
              "The exact maths question using clean Unicode symbols (×, ÷, −, ², □) and 'a/b' for fractions.",
          },
          hint: {
            type: Type.STRING,
            description: "Short 1-sentence method tip (only shown after submission or if requested).",
          },
          correct_answer: {
            type: Type.STRING,
            description:
              "Clean canonical answer (e.g. '756', '36', '13/14', '3/16', '5', '12'). For fractions, provide simplest form.",
          },
          step_by_step: {
            type: Type.STRING,
            description:
              "Clear step-by-step working showing each stage of the calculation so a 10-year-old can learn from mistakes.",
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
    let generatedData;

    // Optional: Upload a sample trainer worksheet to generate a fresh paper matching its style
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const questionCount = Math.min(20, Math.max(5, Number(formData.get("questionCount")) || 12));

      if (!file) {
        return NextResponse.json({ error: "No sample file uploaded." }, { status: 400 });
      }

      const bytes = await file.arrayBuffer();
      const base64Data = Buffer.from(bytes).toString("base64");

      const filePrompt = `
        You are an expert UK 11+ Mathematics tutor for 10–11 year old students.
        Inspect the attached sample worksheet to understand its exact problem types, difficulty level, and layout (e.g., BODMAS sections, missing-box equations, fractions, ratios, column arithmetic).
        Generate a BRAND-NEW ${questionCount}-question practice paper with fresh numbers and new problems matching that style. Do NOT copy the exact numbers from the sheet.
        Use clean Unicode math symbols (×, ÷, −, ², □) and write fractions as "a/b" in simplest form for 'correct_answer'.
        Set 'topic_id' to "custom" for all questions.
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
          responseMimeType: "application/json",
          responseSchema: mathsPaperSchema,
        },
      });

      generatedData = cleanJson(response.text);
    } else {
      // Generate a combined mixed-topic paper from active Supabase math_topics
      const body = await req.json();
      const topics: TopicInput[] = Array.isArray(body.topics) ? body.topics : [];
      const questionCount = Math.min(20, Math.max(5, Number(body.questionCount) || 12));

      if (topics.length === 0) {
        return NextResponse.json(
          { error: "Please select at least one maths topic." },
          { status: 400 }
        );
      }

      const topicSummary = topics
        .map(
          (t) =>
            `- id: "${t.id}" | Topic: "${t.topic_name}" | Priority Weight (missed count): ${
              t.wrong_count || 0
            } | Pattern: ${t.pattern_notes}`
        )
        .join("\n");

      const prompt = `
        You are an expert UK 11+ Mathematics tutor creating a ${questionCount}-question mixed practice paper for a 10–11 year old student.

        Combine ALL of the following selected topics into one well-paced paper. Give extra questions (2–3 questions) to topics with higher Priority Weight (missed count > 0), and at least 1 question to every selected topic:
        ${topicSummary}

        Strict Rules:
        1. Every question MUST return the exact matching 'topic_id' from the list above.
        2. Use clean Unicode symbols: ×, ÷, −, ², and □ for missing boxes/digits (e.g., "19 × 2 = 20 + 10 + □", "87□ − 128 = 747", "7 : 3 = 28 : □").
        3. For BODMAS questions, include left-to-right traps (e.g., "20 − 12 ÷ 4 + 3") and squared numbers (e.g., "6² + 4 × 5 − 8") when those topics are active.
        4. Make sure every division produces a clean whole number (unless the topic is Fractions) and every fraction answer is written in simplest "a/b" form (e.g., "3/16", "13/14").
        5. Double-check all arithmetic so 'correct_answer' and 'step_by_step' are 100% mathematically accurate.
      `;

      const response = await generateWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: mathsPaperSchema,
        },
      });

      generatedData = cleanJson(response.text);
    }

    return NextResponse.json({
      paper: generatedData,
    });
  } catch (err: unknown) {
    console.error("Maths paper generation error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to generate maths paper.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}