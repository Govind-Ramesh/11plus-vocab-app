import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { requireParent } from "../../../lib/requireParent";

export const runtime = "nodejs";

export interface VocabItem {
  word: string;
  synonyms: string[];
  kid_sentence: string;
  image_prompt: string;
}

const vocabResponseSchema = {
  type: Type.ARRAY,
  description: "List of extracted 11+ vocabulary entries.",
  items: {
    type: Type.OBJECT,
    properties: {
      word: {
        type: Type.STRING,
        description: "The target vocabulary word in lowercase.",
      },
      synonyms: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description:
          "Lowercase synonyms. Must include the exact synonym(s) from the source plus 2-3 common 11+ synonyms.",
      },
      kid_sentence: {
        type: Type.STRING,
        description:
          "A simple, engaging sentence for a 10-11 year old using the target word clearly in context.",
      },
      image_prompt: {
        type: Type.STRING,
        description:
          "A safe, bright storybook-style illustration prompt visually depicting the kid_sentence with no text in the image.",
      },
    },
    required: ["word", "synonyms", "kid_sentence", "image_prompt"],
  },
};

function parseDelimitedText(rawText: string): { word: string; synonyms: string[] }[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.includes("-"))
    .map((line) => {
      const cleanedLine = line.replace(/^\d+[\.\)]\s*/, "");
      const [rawWord, ...rest] = cleanedLine.split("-");
      const rawSynonyms = rest.join("-");

      const word = rawWord.trim().toLowerCase();
      const synonyms = rawSynonyms
        .split(/[,\/]/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0);

      return { word, synonyms };
    })
    .filter((item) => item.word.length > 0 && item.synonyms.length > 0);
}

function parseModelJson(rawResponseText: string | undefined): VocabItem[] {
  if (!rawResponseText || !rawResponseText.trim()) {
    throw new Error("Gemini returned an empty response.");
  }
  const cleaned = rawResponseText
    .replace(/^```json\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  return JSON.parse(cleaned) as VocabItem[];
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireParent(req);
    if (!auth.ok) return auth.response;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing in .env.local. Add it and restart npm run dev." },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });

    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    }

    const isImage = file.type.startsWith("image/");
    const isTextFile =
      file.type === "text/plain" ||
      file.type === "text/csv" ||
      file.name.endsWith(".txt") ||
      file.name.endsWith(".csv");

    if (!isImage && !isTextFile) {
      return NextResponse.json(
        { error: "Unsupported file type. Upload an image, .txt, or .csv file." },
        { status: 400 }
      );
    }

    // BRANCH A: Image Upload (Handwritten notebook or textbook page)
    if (isImage) {
      const bytes = await file.arrayBuffer();
      const base64Data = Buffer.from(bytes).toString("base64");

      const prompt = `
        Read all vocabulary words and their paired synonyms/meanings from this image.
        Rules:
1. Ignore line numbers (like "1.", "2.").
2. Normalize the target word and synonyms to lowercase.
3. Always include the exact synonym/meaning written in the image (splitting items separated by "/" or ","), AND add 2-3 additional single-word 11+ synonyms so multiple valid answers are accepted in a quiz.
4. Write a clear, simple sentence suitable for a 10-11 year old (UK 11+ student) using the word.
5. Write a child-friendly storybook illustration prompt showing the scene in that sentence (no words/letters in the picture).
      `;

      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: [
          {
            inlineData: {
              mimeType: file.type,
              data: base64Data,
            },
          },
          prompt,
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: vocabResponseSchema,
        },
      });

      const items = parseModelJson(response.text);
      return NextResponse.json({ items });
    }

    // BRANCH B: Text / CSV File ("word - synonym1, synonym2,")
    const textContent = await file.text();
    const parsedPairs = parseDelimitedText(textContent);

    if (parsedPairs.length === 0) {
      return NextResponse.json(
        {
          error: 'No valid lines found. Format each line as: word - synonym1, synonym2,',
        },
        { status: 400 }
      );
    }

    const enrichPrompt = `
      You are preparing 11+ vocabulary quiz cards for a 10-11 year old student.
      For each entry below, keep the exact word and keep all provided synonyms (plus add 2-3 extra common 11+ synonyms), then generate a simple kid-friendly sentence and a storybook illustration prompt.

      Input entries:
      ${JSON.stringify(parsedPairs, null, 2)}
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: enrichPrompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: vocabResponseSchema,
      },
    });

    const items = parseModelJson(response.text);
    return NextResponse.json({ items });
  } catch (err: unknown) {
    console.error("Extraction error:", err);
    const message = err instanceof Error ? err.message : "Failed to process file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}