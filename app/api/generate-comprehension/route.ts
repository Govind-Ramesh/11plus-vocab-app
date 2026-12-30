import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { randomUUID } from "crypto";
import { generateWithRetry } from "../../../lib/gemini";
import { checkBotId } from "botid/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function buildComprehensionSchema(questionCount: number, isMini: boolean) {
  return {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: "Title of the passage or poem.",
      },
      genre: {
        type: Type.STRING,
        description: "One of: fiction, non-fiction, poetry",
      },
      author_or_source: {
        type: Type.STRING,
        description: "Author name or '11+ Practice Passage'.",
      },
      passage: {
        type: Type.STRING,
        description: isMini
          ? "Short original reading passage (140-190 words). Separate paragraphs or stanzas with double newlines (\\n\\n). For non-fiction, prefix section headings with '## '."
          : "Full original reading passage (320-450 words). Separate paragraphs or stanzas with double newlines (\\n\\n). For non-fiction, prefix section headings with '## '.",
      },
      glossary: {
        type: Type.ARRAY,
        description: isMini
          ? "Optional 0-2 tricky vocabulary definitions shown at the bottom of the passage."
          : "Optional 0-3 tricky vocabulary definitions shown at the bottom of the passage.",
        items: {
          type: Type.OBJECT,
          properties: {
            term: { type: Type.STRING },
            definition: { type: Type.STRING },
          },
          required: ["term", "definition"],
        },
      },
      questions: {
        type: Type.ARRAY,
        description: isMini
          ? `Exactly ${questionCount} short 1-mark questions covering literal retrieval, vocabulary in context, inference, and prediction/evidence.`
          : "12 questions ordered across Challenge 1, Challenge 2, and Challenge 3.",
        items: {
          type: Type.OBJECT,
          properties: {
            id: {
              type: Type.STRING,
              description: isMini
                ? "Unique ID like mini_q1, mini_q2, mini_q3"
                : "Unique ID like c1_q1, c2_q1, c3_q1",
            },
            challenge: {
              type: Type.INTEGER,
              description: "1 for Challenge 1, 2 for Challenge 2, 3 for Challenge 3",
            },
            question_number: {
              type: Type.INTEGER,
              description: isMini
                ? `Sequential question number from 1 to ${questionCount}`
                : "Question number within that challenge (1, 2, 3, 4)",
            },
            type: {
              type: Type.STRING,
              description: isMini
                ? "Must be one of: 'mcq' (tick one option), 'find_and_copy' (exact word/phrase or short fact), or 'short_answer' (inference, phrase meaning, evidence, or prediction)"
                : "Must be one of: 'mcq' (tick one option), 'true_false' (4-row True/False grid), 'find_and_copy' (exact word/phrase or short fact), or 'short_answer' (inference, phrase meaning, character intent, evidence, or prediction)",
            },
            prompt: {
              type: Type.STRING,
              description: "The exact question text shown to the student.",
            },
            marks: {
              type: Type.INTEGER,
              description: isMini
                ? "Always 1 mark per question."
                : "Marks available (1 or 2).",
            },
            options: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                "For 'mcq' only: 4 answer choices. Empty array for other types.",
            },
            correct_option: {
              type: Type.STRING,
              description:
                "For 'mcq' only: exact string matching the right option.",
            },
            statements: {
              type: Type.ARRAY,
              description:
                "For 'true_false' only: 4 statements with boolean answers. Empty array for other types.",
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  answer: { type: Type.BOOLEAN },
                },
                required: ["text", "answer"],
              },
            },
            acceptable_answers: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                "For 'find_and_copy': exact word(s)/phrases accepted. For 'short_answer': key points required for full marks.",
            },
            model_answer: {
              type: Type.STRING,
              description:
                "Clear, kid-friendly model answer and explanation shown after grading.",
            },
          },
          required: [
            "id",
            "challenge",
            "question_number",
            "type",
            "prompt",
            "marks",
            "options",
            "correct_option",
            "statements",
            "acceptable_answers",
            "model_answer",
          ],
        },
      },
    },
    required: [
      "title",
      "genre",
      "author_or_source",
      "passage",
      "glossary",
      "questions",
    ],
  };
}

const BASE_BLUEPRINT = `
You are an expert UK 11+ and KS2 English comprehension author.
Create a BRAND-NEW, original reading comprehension passage (320-450 words) for a 10-11 year old student, plus a 12-question comprehension paper modeled strictly on UK 11+ / KS2 Challenge 1, 2, 3 worksheets.

Passage Formatting Rules:
- If 'non-fiction': Write 4-5 informative paragraphs with clear section subheadings prefixed by '## ' (matching the actual sections of the topic).
- If 'fiction': Write a vivid narrative scene with strong verbs, adjectives, and figurative language, plus 2-3 glossary terms for specialized words.
- If 'poetry': Write 4-6 rhyming/rhythmic stanzas separated by '\\n\\n' using similes, personification, and rich imagery.

Question Paper Structure (4 questions per Challenge, 12 questions total):
- Challenge 1 (Literal Retrieval & Vocabulary — 1 mark each):
  - Q1: 'find_and_copy' — literal fact retrieval from the text.
  - Q2: 'mcq' — "Which of these words is closest in meaning to '...' in this sentence?" with 4 options.
  - Q3: 'find_and_copy' — "Find and copy a word or phrase that shows..."
  - Q4: 'find_and_copy' — direct detail or reference question.
- Challenge 2 (Inference, Evidence & Figurative Language — 1-2 marks each):
  - Q1: 'short_answer' (1 mark) — inference question referencing a specific paragraph/heading.
  - Q2: 'short_answer' (2 marks) — explain the meaning of a figurative phrase or word choice in context.
  - Q3: 'find_and_copy' (1 mark) — "Find and copy another word in the text that means the same as..."
  - Q4: 'short_answer' (2 marks) — evidence-backed inference ("Why do you think... Give evidence from the text.").
- Challenge 3 (Deep Inference, True/False & Prediction — 1-2 marks each):
  - Q1: 'true_false' (2 marks) — 4 statements testing careful reading (mix of true and false).
  - Q2: 'short_answer' (2 marks) — character trait or author/poet intent ("What does this tell you about...").
  - Q3: 'short_answer' (1 mark) — overall theme, summary, or lasting impact.
  - Q4: 'short_answer' (2 marks) — open-ended prediction or personal evaluation ("What do you think might happen next? Give a reason based on the text.").
`;

function buildMiniBlueprint(questionCount: number): string {
  const questionPlan = [
    `- Q1 (challenge: 1, marks: 1): 'find_and_copy' — literal fact retrieval from the passage.`,
    `- Q2 (challenge: 1, marks: 1): 'mcq' — "Which of these words is closest in meaning to '...' in this sentence?" with 4 distinct options.`,
    `- Q3 (challenge: 1, marks: 1): 'find_and_copy' — "Find and copy a word or phrase that shows..."`,
    `- Q4 (challenge: 2, marks: 1): 'short_answer' — inference or figurative language meaning in context.`,
    `- Q5 (challenge: 2, marks: 1): 'short_answer' — evidence-backed inference or character/author intent ("Why do you think...? Give one clue from the text.").`,
    `- Q6 (challenge: 3, marks: 1): 'short_answer' — overall theme, summary, or prediction based on the text.`,
    `- Q7 (challenge: 2, marks: 1): 'mcq' — another vocabulary or author-choice question with 4 distinct options.`,
    `- Q8 (challenge: 3, marks: 1): 'short_answer' — quick reflection or alternative explanation backed by the passage.`,
  ]
    .slice(0, questionCount)
    .join("\n");

  return `
You are an expert UK 11+ and KS2 English comprehension author.
Create a BRAND-NEW, original MINI reading comprehension passage (140-190 words) for a 10-11 year old student, suitable for a notebook mock exam paper, plus EXACTLY ${questionCount} short questions (1 mark each).

Passage Formatting Rules:
- Keep it concise (140-190 words total) so it fits neatly inside a combined mock test.
- If 'non-fiction': Write 2-3 short informative paragraphs with clear section subheadings prefixed by '## '.
- If 'fiction': Write 2-3 vivid narrative paragraphs with rich verbs and figurative language, plus 0-2 glossary terms for tricky words.
- If 'poetry': Write 3 short rhyming/rhythmic stanzas (4 lines each) separated by '\\n\\n' using similes, personification, and imagery.

Question Paper Rules (EXACTLY ${questionCount} questions, marks = 1 for every question, empty statements array):
${questionPlan}
`;
}

const THEME_POOLS: Record<string, string[]> = {
  fiction: [
    "a forgotten canal lock keeper's cottage at dusk",
    "a clockmaker's apprentice discovering a locked brass case",
    "a windswept Scottish island lighthouse during a power cut",
    "a school archaeology dig turning up an unexpected Roman coin",
    "a bustling Victorian railway station on a foggy morning",
    "an overgrown walled botanical garden behind an old manor",
    "a mountain rescue dog training day in the Lake District",
    "a nocturnal market square during a lantern festival",
    "a riverside boathouse right before an autumn regatta",
    "a cramped observatory dome watching a rare comet",
  ],
  "non-fiction": [
    "how deep-sea hydrothermal vents support wildlife without sunlight",
    "the engineering behind Roman aqueducts and arches",
    "how migrating Arctic terns navigate thousands of miles",
    "the history of printing presses and how they changed reading",
    "how honeybees communicate food locations through waggle dances",
    "how tidal power stations harness ocean currents",
    "the invention of the marine chronometer for ocean navigation",
    "how desert plants store water and survive extreme heat",
    "the Great Fire of London and how city building rules changed",
    "how suspension bridges handle wind, weight, and motion",
  ],
  poetry: [
    "a winter steam train crossing a snowy stone viaduct",
    "an empty seaside pier after the summer crowds leave",
    "a thunderstorm rolling across dry countryside fields",
    "a spider rebuilding its web after morning frost",
    "fireflies or streetlamps waking up along a quiet lane",
    "the shifting shapes of clouds on a breezy April afternoon",
    "an old harbour wall battered by high tide waves",
    "a busy beehive humming inside a summer orchard",
    "fallen chestnut leaves swirling through a town park",
    "a night sky over quiet hills before sunrise",
  ],
};

const ANGLE_POOL = [
  "focus on sensory details of sound, texture, and light rather than generic visual description",
  "keep the pace brisk with a clear turning point or surprising discovery midway through",
  "use fresh, uncommon character names and vivid everyday UK/world vocabulary",
  "contrast a calm opening with a dramatic or thought-provoking closing paragraph/stanza",
  "include a subtle clue in the first half that pays off in the final section",
];

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function buildVariationCue(genre: string, hasCustomTopic: boolean): string {
  const pool = THEME_POOLS[genre] || THEME_POOLS.fiction;
  const angle = pickRandom(ANGLE_POOL);
  const lines = [
    `Variation token: ${randomUUID()}`,
    `Craft direction: ${angle}.`,
  ];

  if (!hasCustomTopic) {
    lines.push(
      `Suggested fresh subject/setting (adapt creatively or invent an equally distinct one): ${pickRandom(
        pool
      )}.`
    );
  } else {
    lines.push(
      `Take a fresh, unexpected angle on the requested topic rather than the most predictable textbook version.`
    );
  }

  return lines.join("\n        ");
}

function sanitizeAvoidList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim().slice(0, 200))
    .slice(-25);
}

function buildAvoidBlock(avoidPassages: string[]): string {
  if (avoidPassages.length === 0) return "";
  return `\n        Do NOT repeat, reuse titles from, reuse characters from, or closely mirror any of these recently generated passages:\n        ${avoidPassages
    .map((p) => `- ${p}`)
    .join("\n        ")}`;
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
    let generatedData;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const topic = String(formData.get("topic") || "").trim();

      let avoidPassages: string[] = [];
      const rawAvoid = formData.get("avoidPassages");
      if (typeof rawAvoid === "string" && rawAvoid.trim()) {
        try {
          avoidPassages = sanitizeAvoidList(JSON.parse(rawAvoid));
        } catch {
          avoidPassages = [];
        }
      }

      if (!file) {
        return NextResponse.json(
          { error: "No sample file provided." },
          { status: 400 }
        );
      }

      const bytes = await file.arrayBuffer();
      const base64Data = Buffer.from(bytes).toString("base64");
      const variationCue = [
        `Variation token: ${randomUUID()}`,
        `Craft direction: ${pickRandom(ANGLE_POOL)}.`,
      ].join("\n        ");

      const sampleGuidedPrompt = `
        ${BASE_BLUEPRINT}

        IMPORTANT: Look at the attached sample worksheet to match its exact genre, reading level, tone, and Challenge 1–3 question pattern, then write a COMPLETELY NEW, ORIGINAL passage and NEW questions on a fresh topic. Do NOT copy the passage or questions from the attached file.
        ${topic ? `Use this topic for the new passage: ${topic}` : ""}

        ${variationCue}${buildAvoidBlock(avoidPassages)}
      `;

      const response = await generateWithRetry(ai, {
        contents: [
          {
            inlineData: {
              mimeType: file.type || "application/pdf",
              data: base64Data,
            },
          },
          sampleGuidedPrompt,
        ],
        config: {
          temperature: 1.0,
          responseMimeType: "application/json",
          responseSchema: buildComprehensionSchema(12, false),
        },
      });

      generatedData = cleanJson(response.text);
    } else {
      const body = await req.json();
      const isMini = body.mode === "mini";
      const miniCount = Math.min(
        8,
        Math.max(3, Math.round(Number(body.questionCount) || 4))
      );
      const genre = String(body.genre || "fiction").toLowerCase();
      const topic = String(body.topic || "").trim();
      const avoidPassages = sanitizeAvoidList(body.avoidPassages);
      const variationCue = buildVariationCue(genre, Boolean(topic));

      const blueprint = isMini ? buildMiniBlueprint(miniCount) : BASE_BLUEPRINT;
      const schema = buildComprehensionSchema(
        isMini ? miniCount : 12,
        isMini
      );

      const prompt = `
        ${blueprint}

        Requested Genre: ${genre}
        ${
          topic
            ? `Requested Topic / Theme: ${topic}`
            : "Choose an imaginative, age-appropriate topic suitable for UK 11+ preparation."
        }

        ${variationCue}${buildAvoidBlock(avoidPassages)}
      `;

      const response = await generateWithRetry(ai, {
        contents: prompt,
        config: {
          temperature: 1.0,
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      });

      generatedData = cleanJson(response.text);
    }

    const totalMarks = Array.isArray(generatedData.questions)
      ? generatedData.questions.reduce(
          (sum: number, q: { marks?: number }) => sum + (Number(q.marks) || 1),
          0
        )
      : 15;

    return NextResponse.json(
      {
        item: {
          ...generatedData,
          total_marks: totalMarks,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err: unknown) {
    console.error("Comprehension generation error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to generate comprehension.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}