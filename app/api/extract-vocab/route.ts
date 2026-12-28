import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { requireParent } from "../../../lib/requireParent";
import { checkBotId } from "botid/server";
import { GEMINI_MODEL } from "../../../lib/gemini";

export const runtime = "nodejs";
export const maxDuration = 60;

export type VocabRelationType = "synonym" | "antonym";

export interface VocabItem {
  word: string;
  relation_type: VocabRelationType;
  synonyms: string[]; // Accepted synonyms when relation_type is "synonym", or accepted antonyms when "antonym"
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
      relation_type: {
        type: Type.STRING,
        enum: ["synonym", "antonym"],
        description:
          "Use 'antonym' ONLY when the source marks the pair with 'x' or '×' between the word and its opposite (including tightly spaced handwritten forms like 'wordx opposite' or dotted separators like 'word...x...opposite'). Otherwise use 'synonym'.",
      },
      synonyms: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description:
          "Lowercase accepted answer words. If relation_type is 'synonym', include the exact synonym/meaning(s) from the source plus 2-3 common single-word 11+ synonyms. If relation_type is 'antonym', include the exact antonym(s) from the source plus 2-3 common single-word 11+ antonyms (do NOT mix synonyms into antonyms).",
      },
      kid_sentence: {
        type: Type.STRING,
        description:
          "A simple, engaging sentence for a 10-11 year old using the target word clearly in context. For antonyms, a short contrast sentence showing the opposite works well.",
      },
      image_prompt: {
        type: Type.STRING,
        description:
          "A safe, bright storybook-style illustration prompt visually depicting the kid_sentence with no text in the image.",
      },
    },
    required: ["word", "relation_type", "synonyms", "kid_sentence", "image_prompt"],
  },
};

// Matches " x ", "...x...", or "×" without matching words like "extend", "extra", or "tax"
const ANTONYM_SEP_REGEX = /(?:\s+|\.{2,})[xX](?:\s+|\.{2,})|\s*×\s*/;

interface ParsedPair {
  word: string;
  relation_type: VocabRelationType;
  synonyms: string[];
}

function cleanEntryText(value: string): string {
  return value.trim().toLowerCase().replace(/\.+$/, "").trim();
}

function splitAnswerList(raw: string): string[] {
  return raw
    .split(/[,\/]/)
    .map((s) => cleanEntryText(s))
    .filter((s) => s.length > 0);
}

function parseDelimitedText(rawText: string): ParsedPair[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^\d+[\.\)]\s*/, ""))
    .filter((line) => line.length > 0)
    .map((cleanedLine): ParsedPair | null => {
      const antMatch = cleanedLine.match(ANTONYM_SEP_REGEX);
      if (antMatch && antMatch.index !== undefined) {
        const rawWord = cleanedLine.slice(0, antMatch.index);
        const rawAnswers = cleanedLine.slice(antMatch.index + antMatch[0].length);
        const word = cleanEntryText(rawWord);
        const synonyms = splitAnswerList(rawAnswers);
        if (word && synonyms.length > 0) {
          return { word, relation_type: "antonym", synonyms };
        }
        return null;
      }

      if (cleanedLine.includes("-")) {
        const [rawWord, ...rest] = cleanedLine.split("-");
        const word = cleanEntryText(rawWord);
        const synonyms = splitAnswerList(rest.join("-"));
        if (word && synonyms.length > 0) {
          return { word, relation_type: "synonym", synonyms };
        }
      }

      return null;
    })
    .filter((item): item is ParsedPair => item !== null);
}

function normalizeVocabItems(rawItems: unknown): VocabItem[] {
  if (!Array.isArray(rawItems)) {
    throw new Error("Gemini returned an unexpected JSON structure.");
  }

  return rawItems
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === "object")
    )
    .map((entry) => {
      const word = cleanEntryText(String(entry.word ?? ""));
      const rawType = String(entry.relation_type ?? "").trim().toLowerCase();
      const relation_type: VocabRelationType =
        rawType === "antonym" ? "antonym" : "synonym";

      const rawList = Array.isArray(entry.synonyms) ? entry.synonyms : [];
      const synonyms = Array.from(
        new Set(
          rawList
            .map((s) => cleanEntryText(String(s ?? "")))
            .filter((s) => s.length > 0)
        )
      );

      return {
        word,
        relation_type,
        synonyms,
        kid_sentence: String(entry.kid_sentence ?? "").trim(),
        image_prompt: String(entry.image_prompt ?? "").trim(),
      };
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

  return normalizeVocabItems(JSON.parse(cleaned));
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireParent(req);
    if (!auth.ok) return auth.response;

      const { isBot, classificationCategory } = await checkBotId();
  if (isBot) {
    console.warn("Blocked by BotID", { classificationCategory });
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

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

    const lowerName = file.name.toLowerCase();
    const isImage = file.type.startsWith("image/");
    const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
    const isTextFile =
      file.type === "text/plain" ||
      file.type === "text/csv" ||
      lowerName.endsWith(".txt") ||
      lowerName.endsWith(".csv");

    if (!isImage && !isPdf && !isTextFile) {
      return NextResponse.json(
        { error: "Unsupported file type. Upload an image, PDF, .txt, or .csv file." },
        { status: 400 }
      );
    }

    // BRANCH A: Image or PDF Upload (Handwritten notebook or textbook page)
    if (isImage || isPdf) {
      const bytes = await file.arrayBuffer();
      const base64Data = Buffer.from(bytes).toString("base64");

      const prompt = `
        Read all vocabulary pairs from this handwritten/printed page. Ignore headers (like "Date", "Page", "H.W"), line numbers (like "1.", "2."), and stray lone margin letters.

        Rules:
        1. Detect relation_type carefully:
           - If the source has an "x" or "×" marker between the word and its paired opposite (even if tightly spaced like "criticismx praise" or surrounded by dots like "then...x...now"), set relation_type to "antonym".
           - Otherwise (dash "-", space, or stacked pair without "x"/"×"), set relation_type to "synonym".
        2. Normalize the target word and all paired words to lowercase, removing trailing full stops. Fix obvious spacing slips in compound words (e.g. "heart felt" -> "heartfelt").
        3. Keep duplicate target words as SEPARATE entries if they appear twice with different relations or meanings (e.g., an antonym pair and a synonym pair for the same word, or two homonym meanings).
        4. Populate 'synonyms' strictly matching relation_type:
           - If relation_type is "synonym": include the exact synonym/meaning(s) written in the sheet (splitting items separated by "/" or ","), AND add 2-3 additional single-word 11+ synonyms.
           - If relation_type is "antonym": include the exact antonym(s) written in the sheet, AND add 2-3 additional single-word 11+ antonyms. Do NOT add synonyms to an antonym entry.
        5. Write a clear, simple sentence suitable for a 10-11 year old (UK 11+ student) using the target word clearly in context.
        6. Write a child-friendly storybook illustration prompt showing the scene in that sentence (no words/letters in the picture).
      `;

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            inlineData: {
              mimeType: isPdf ? "application/pdf" : file.type,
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

    // BRANCH B: Text / CSV File ("word - syn1, syn2" or "word x antonym1, antonym2")
    const textContent = await file.text();
    const parsedPairs = parseDelimitedText(textContent);

    if (parsedPairs.length === 0) {
      return NextResponse.json(
        {
          error:
            'No valid lines found. Use "word - synonym1, synonym2" for synonyms or "word x antonym" for antonyms.',
        },
        { status: 400 }
      );
    }

    const enrichPrompt = `
      You are preparing 11+ vocabulary quiz cards for a 10-11 year old student.
      For each entry below, keep the EXACT word, keep the EXACT relation_type ("synonym" or "antonym"), and keep all provided words in 'synonyms':
      - When relation_type is "synonym", add 2-3 extra common single-word 11+ SYNONYMS.
      - When relation_type is "antonym", add 2-3 extra common single-word 11+ ANTONYMS (opposites). Do NOT add synonyms.
      Keep every entry in the same order and generate a simple kid-friendly sentence and a storybook illustration prompt.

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

    const rawItems = parseModelJson(response.text);

    // Guarantee parsed relation_type stays locked if Gemini returned items in matching order
    const items = rawItems.map((item, idx) =>
      parsedPairs[idx] && parsedPairs[idx].word === item.word
        ? { ...item, relation_type: parsedPairs[idx].relation_type }
        : item
    );

    return NextResponse.json({ items });
  } catch (err: unknown) {
    console.error("Extraction error:", err);
    const message = err instanceof Error ? err.message : "Failed to process file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}