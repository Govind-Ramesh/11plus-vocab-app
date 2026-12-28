import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { generateWithRetry } from "../../../lib/gemini";
import { checkBotId } from "botid/server";

export const runtime = "nodejs";
export const maxDuration = 60;

interface ComprehensionQuestion {
  id: string;
  challenge: number;
  question_number: number;
  type: "mcq" | "true_false" | "find_and_copy" | "short_answer";
  prompt: string;
  marks: number;
  options: string[];
  correct_option: string;
  statements: { text: string; answer: boolean }[];
  acceptable_answers: string[];
  model_answer: string;
}

const aiGradingSchema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      id: { type: Type.STRING },
      awarded_marks: { type: Type.INTEGER },
      feedback: { type: Type.STRING },
    },
    required: ["id", "awarded_marks", "feedback"],
  },
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”"'.,!?;:()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(req: NextRequest) {
  const { isBot, classificationCategory } = await checkBotId();
  if (isBot) {
    console.warn("Blocked by BotID", { classificationCategory });
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }
  try {
    const body = await req.json();
    const passage: string = String(body.passage || "");
    const questions: ComprehensionQuestion[] = Array.isArray(body.questions)
      ? body.questions
      : [];
    const userAnswers: Record<string, unknown> = body.userAnswers || {};

    const results: Record<
      string,
      { awarded_marks: number; max_marks: number; feedback: string }
    > = {};

    const openEndedBatch: {
      id: string;
      prompt: string;
      max_marks: number;
      acceptable_answers: string[];
      model_answer: string;
      student_answer: string;
    }[] = [];

    for (const q of questions) {
      const rawAns = userAnswers[q.id];

      if (q.type === "mcq") {
        const chosen = typeof rawAns === "string" ? rawAns.trim() : "";
        const isRight =
          chosen.length > 0 && normalize(chosen) === normalize(q.correct_option);

        results[q.id] = {
          awarded_marks: isRight ? q.marks : 0,
          max_marks: q.marks,
          feedback: isRight
            ? "Spot on! Correct option selected."
            : `The correct answer is "${q.correct_option}". ${q.model_answer}`,
        };
        continue;
      }

      if (q.type === "true_false") {
        const ansArray = Array.isArray(rawAns) ? rawAns : [];
        let correctRows = 0;
        q.statements.forEach((stmt, idx) => {
          if (ansArray[idx] === stmt.answer) correctRows++;
        });

        let awarded = 0;
        if (q.statements.length > 0) {
          if (correctRows === q.statements.length) {
            awarded = q.marks;
          } else if (
            correctRows >= Math.ceil(q.statements.length / 2) &&
            q.marks >= 2
          ) {
            awarded = 1;
          }
        }

        results[q.id] = {
          awarded_marks: awarded,
          max_marks: q.marks,
          feedback:
            awarded === q.marks
              ? `Brilliant! You got all ${q.statements.length} statements right.`
              : `You got ${correctRows} out of ${q.statements.length} statements right. ${q.model_answer}`,
        };
        continue;
      }

      if (q.type === "find_and_copy") {
        const studentStr = typeof rawAns === "string" ? rawAns.trim() : "";
        if (!studentStr) {
          results[q.id] = {
            awarded_marks: 0,
            max_marks: q.marks,
            feedback: `No answer entered. Model answer: ${q.model_answer}`,
          };
          continue;
        }

        const normStudent = normalize(studentStr);
        const exactHit = q.acceptable_answers.some((acc) => {
          const normAcc = normalize(acc);
          return (
            normStudent === normAcc ||
            (normAcc.length >= 3 && normStudent.includes(normAcc))
          );
        });

        if (exactHit) {
          results[q.id] = {
            awarded_marks: q.marks,
            max_marks: q.marks,
            feedback:
              "Great retrieval! You found the exact information from the text.",
          };
        } else {
          openEndedBatch.push({
            id: q.id,
            prompt: q.prompt,
            max_marks: q.marks,
            acceptable_answers: q.acceptable_answers,
            model_answer: q.model_answer,
            student_answer: studentStr,
          });
        }
        continue;
      }

      const studentStr = typeof rawAns === "string" ? rawAns.trim() : "";
      if (!studentStr) {
        results[q.id] = {
          awarded_marks: 0,
          max_marks: q.marks,
          feedback: `No answer entered. Model answer: ${q.model_answer}`,
        };
      } else {
        openEndedBatch.push({
          id: q.id,
          prompt: q.prompt,
          max_marks: q.marks,
          acceptable_answers: q.acceptable_answers,
          model_answer: q.model_answer,
          student_answer: studentStr,
        });
      }
    }

    if (openEndedBatch.length > 0) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        for (const item of openEndedBatch) {
          results[item.id] = {
            awarded_marks: 0,
            max_marks: item.max_marks,
            feedback: `Model answer: ${item.model_answer}`,
          };
        }
      } else {
        const ai = new GoogleGenAI({ apiKey });
        const gradingPrompt = `
          You are an encouraging UK 11+ English teacher marking a 10-11 year old student's comprehension answers.
          Be fair, ignore minor spelling typos if the comprehension point is clear, and award partial marks (e.g. 1 out of 2) when part of a 2-mark point is made.
          For Prediction questions, award full marks if the prediction is logical and linked to clues in the passage.
          Keep feedback warm, clear, and under 2 sentences per question.

          Passage:
          ${passage}

          Questions to grade:
          ${JSON.stringify(openEndedBatch, null, 2)}
        `;

        const response = await generateWithRetry(ai, {
          contents: gradingPrompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: aiGradingSchema,
          },
        });

        const gradedList = JSON.parse(
          (response.text || "[]")
            .replace(/^```json\s*/i, "")
            .replace(/```\s*$/i, "")
            .trim()
        ) as { id: string; awarded_marks: number; feedback: string }[];

        for (const g of gradedList) {
          const orig = openEndedBatch.find((b) => b.id === g.id);
          if (orig) {
            const clamped = Math.max(
              0,
              Math.min(orig.max_marks, Number(g.awarded_marks) || 0)
            );
            results[g.id] = {
              awarded_marks: clamped,
              max_marks: orig.max_marks,
              feedback: g.feedback,
            };
          }
        }
      }
    }

    let totalAwarded = 0;
    let totalMax = 0;
    for (const q of questions) {
      totalMax += q.marks;
      totalAwarded += results[q.id]?.awarded_marks || 0;
    }

    return NextResponse.json({
      results,
      totalAwarded,
      totalMax,
    });
  } catch (err: unknown) {
    console.error("Comprehension grading error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to grade comprehension.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}