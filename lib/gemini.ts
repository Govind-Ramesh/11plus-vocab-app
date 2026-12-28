import { GoogleGenAI } from "@google/genai";

export const GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

type GenerateParams = Omit<
  Parameters<GoogleGenAI["models"]["generateContent"]>[0],
  "model"
> & { model?: string };

function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;

  const status =
    (err as { status?: number }).status ??
    (err as { code?: number }).code ??
    (err as { error?: { code?: number } }).error?.code;

  // Retry on rate limits (429) and temporary server/overload errors (500-504)
  if (typeof status === "number" && [429, 500, 502, 503, 504].includes(status)) {
    return true;
  }

  const rawMessage = (
    err instanceof Error ? err.message : JSON.stringify(err)
  ).toLowerCase();

  return (
    rawMessage.includes("busy") ||
    rawMessage.includes("overloaded") ||
    rawMessage.includes("try again") ||
    rawMessage.includes("unavailable") ||
    rawMessage.includes("resource_exhausted") ||
    rawMessage.includes("rate limit") ||
    rawMessage.includes("503") ||
    rawMessage.includes("429") ||
    rawMessage.includes("timeout") ||
    rawMessage.includes("fetch failed") ||
    rawMessage.includes("econnreset")
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateWithRetry(
  ai: GoogleGenAI,
  params: GenerateParams,
  maxAttempts = 3
) {
  const model = params.model || GEMINI_MODEL;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent({
        ...params,
        model,
      });
    } catch (err: unknown) {
      lastError = err;

      // Do not retry permanent errors (e.g. invalid API key or bad request)
      if (!isTransientError(err) || attempt === maxAttempts) {
        throw err;
      }

      // Progressive backoff capped at 5s + jitter so it keeps retrying smoothly
      const delayMs = Math.min(1000 * attempt, 5000) + Math.floor(Math.random() * 500);
      console.warn(
        `Gemini busy (attempt ${attempt}/${maxAttempts}). Retrying in ${delayMs}ms...`
      );
      await sleep(delayMs);
    }
  }

  throw lastError;
}