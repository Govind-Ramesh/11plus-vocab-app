"use client";

import { useState } from "react";
import { supabase } from "../../lib/supabase";
import ParentGate from "../../components/ParentGate";
import { useParentAuth } from "../../components/ParentAuthProvider";

type RelationType = "synonym" | "antonym";

interface VocabItem {
  word: string;
  relation_type: RelationType;
  synonyms: string[];
  kid_sentence: string;
  image_prompt: string;
}

function UploadVocabContent() {
  const { session } = useParentAuth();
  const [items, setItems] = useState<VocabItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  function getAuthHeaders(): Record<string, string> {
    if (!session?.access_token) return {};
    return { Authorization: `Bearer ${session.access_token}` };
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setStatusMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/extract-vocab", {
        method: "POST",
        headers: getAuthHeaders(),
        body: formData,
      });

      const rawText = await res.text();
      if (!rawText) {
        throw new Error(`Server returned an empty response (HTTP ${res.status}).`);
      }

      const data = JSON.parse(rawText);
      if (!res.ok) throw new Error(data.error || "Extraction failed");

      const normalizedItems: VocabItem[] = (data.items || []).map(
        (item: Partial<VocabItem>) => ({
          word: String(item.word ?? ""),
          relation_type:
            item.relation_type === "antonym" ? "antonym" : "synonym",
          synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
          kid_sentence: String(item.kid_sentence ?? ""),
          image_prompt: String(item.image_prompt ?? ""),
        })
      );

      const antCount = normalizedItems.filter(
        (i) => i.relation_type === "antonym"
      ).length;
      const synCount = normalizedItems.length - antCount;

      setItems(normalizedItems);
      setStatusMessage(
        `Extracted ${normalizedItems.length} words (${synCount} synonyms, ${antCount} antonyms). Review below before saving.`
      );
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : "Error reading file.");
    } finally {
      setLoading(false);
      e.target.value = "";
    }
  }

  function updateItem(index: number, field: keyof VocabItem, value: string) {
    setItems((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        if (field === "synonyms") {
          return {
            ...item,
            synonyms: value
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          };
        }
        if (field === "relation_type") {
          return {
            ...item,
            relation_type: value === "antonym" ? "antonym" : "synonym",
          };
        }
        return { ...item, [field]: value };
      })
    );
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  async function generateImagesSequentially(
    targets: { word: string; image_prompt: string }[]
  ) {
    let successCount = 0;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      setStatusMessage(
        `Generating illustration ${i + 1} of ${targets.length}: "${target.word}"...`
      );

      const res = await fetch("/api/generate-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          word: target.word,
          image_prompt: target.image_prompt,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(`Failed on "${target.word}": ${data.error || res.statusText}`);
      }
      successCount++;
    }

    return successCount;
  }

  async function handleSaveToSupabase() {
    if (items.length === 0) return;
    setSaving(true);
    setStatusMessage("Saving words to Supabase...");

    try {
      // Merge duplicate (word, relation_type) entries in the same upload so upsert never conflicts
      const mergedMap = new Map<
        string,
        {
          word: string;
          relation_type: RelationType;
          synonyms: string[];
          kid_sentence: string;
          image_prompt: string;
        }
      >();

      for (const item of items) {
        const cleanWord = item.word.trim().toLowerCase();
        if (!cleanWord) continue;
        const relationType: RelationType =
          item.relation_type === "antonym" ? "antonym" : "synonym";
        const key = `${cleanWord}::${relationType}`;
        const cleanAnswers = Array.from(
          new Set(item.synonyms.map((s) => s.trim().toLowerCase()).filter(Boolean))
        );

        const existing = mergedMap.get(key);
        if (existing) {
          existing.synonyms = Array.from(
            new Set([...existing.synonyms, ...cleanAnswers])
          );
          if (!existing.kid_sentence && item.kid_sentence.trim()) {
            existing.kid_sentence = item.kid_sentence.trim();
          }
          if (!existing.image_prompt && item.image_prompt.trim()) {
            existing.image_prompt = item.image_prompt.trim();
          }
        } else {
          mergedMap.set(key, {
            word: cleanWord,
            relation_type: relationType,
            synonyms: cleanAnswers,
            kid_sentence: item.kid_sentence.trim(),
            image_prompt: item.image_prompt.trim(),
          });
        }
      }

      const rows = Array.from(mergedMap.values());
      if (rows.length === 0) {
        setStatusMessage("No valid words to save.");
        return;
      }

      const { error } = await supabase
        .from("vocabulary_words")
        .upsert(rows, { onConflict: "word,relation_type" });

      if (error) throw error;

      // Deduplicate image generation calls by word
      const imageTargetsMap = new Map<
        string,
        { word: string; image_prompt: string }
      >();
      for (const row of rows) {
        if (row.image_prompt && !imageTargetsMap.has(row.word)) {
          imageTargetsMap.set(row.word, {
            word: row.word,
            image_prompt: row.image_prompt,
          });
        }
      }

      const generated = await generateImagesSequentially(
        Array.from(imageTargetsMap.values())
      );
      setStatusMessage(
        `Saved ${rows.length} words and generated ${generated} illustrations!`
      );
      setItems([]);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Failed to save to Supabase.";
      setStatusMessage(`Error: ${message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerateMissingImages() {
    setSaving(true);
    setStatusMessage("Checking Supabase for words without illustrations...");

    try {
      const { data, error } = await supabase
        .from("vocabulary_words")
        .select("word, image_prompt")
        .is("image_url", null);

      if (error) throw error;

      const missingMap = new Map<
        string,
        { word: string; image_prompt: string }
      >();
      for (const row of data || []) {
        if (row.image_prompt && !missingMap.has(row.word)) {
          missingMap.set(row.word, row);
        }
      }

      const missing = Array.from(missingMap.values());
      if (missing.length === 0) {
        setStatusMessage("All saved words already have illustrations!");
        return;
      }

      const generated = await generateImagesSequentially(missing);
      setStatusMessage(`Generated and saved ${generated} illustrations to Supabase!`);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Failed to generate missing images.";
      setStatusMessage(`Error: ${message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">11+ Vocabulary Uploader</h1>
          <p className="mt-1 text-sm text-slate-600">
            Upload a notebook photo, PDF, or <code>.txt</code> / <code>.csv</code> file
            formatted as <code>word - synonym1, synonym2</code> or{" "}
            <code>word x antonym</code>
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerateMissingImages}
          disabled={saving || loading}
          className="rounded-lg border border-indigo-200 bg-white px-4 py-2 text-xs font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:opacity-50"
        >
          Generate Missing Images for Existing Words
        </button>
      </div>

      {/* Upload Box */}
      <label className="mt-6 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50/50 p-8 text-center transition hover:bg-indigo-50">
        <span className="text-base font-semibold text-indigo-700">
          {loading ? "Reading words with Gemini..." : "Tap to take photo or choose file"}
        </span>
        <span className="mt-1 text-xs text-slate-500">
          Supports JPG, PNG, WebP, PDF, TXT, and CSV
        </span>
        <input
          type="file"
          accept="image/*,application/pdf,.pdf,.txt,.csv,text/plain,text/csv"
          onChange={handleFileUpload}
          disabled={loading || saving}
          className="hidden"
        />
      </label>

      {statusMessage && (
        <div className="mt-4 rounded-lg bg-slate-100 p-3 text-sm font-medium text-slate-800">
          {statusMessage}
        </div>
      )}

      {/* Editable Review List */}
      {items.length > 0 && (
        <div className="mt-6 space-y-4">
          {items.map((item, idx) => {
            const isAntonym = item.relation_type === "antonym";
            return (
              <div
                key={idx}
                className={`rounded-xl border p-4 shadow-sm ${
                  isAntonym
                    ? "border-amber-300 bg-amber-50/30"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="flex-1">
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Word
                    </label>
                    <input
                      type="text"
                      value={item.word}
                      onChange={(e) => updateItem(idx, "word", e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
                    />
                  </div>

                  <div className="w-full sm:w-36">
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Type
                    </label>
                    <select
                      value={item.relation_type}
                      onChange={(e) =>
                        updateItem(idx, "relation_type", e.target.value)
                      }
                      className={`mt-1 w-full rounded-lg border px-2.5 py-2 text-sm font-bold ${
                        isAntonym
                          ? "border-amber-400 bg-amber-100 text-amber-900"
                          : "border-indigo-200 bg-indigo-50 text-indigo-800"
                      }`}
                    >
                      <option value="synonym">Synonym</option>
                      <option value="antonym">Antonym (×)</option>
                    </select>
                  </div>

                  <div className="flex-[2]">
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      {isAntonym
                        ? "Accepted Antonyms (comma-separated)"
                        : "Accepted Synonyms (comma-separated)"}
                    </label>
                    <input
                      type="text"
                      value={item.synonyms.join(", ")}
                      onChange={(e) => updateItem(idx, "synonyms", e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => removeItem(idx)}
                    className="self-end rounded-lg px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>

                <div className="mt-3">
                  <label className="text-xs font-semibold uppercase text-slate-500">
                    Kid-Friendly Sentence
                  </label>
                  <input
                    type="text"
                    value={item.kid_sentence}
                    onChange={(e) => updateItem(idx, "kid_sentence", e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleSaveToSupabase}
            disabled={saving}
            className="w-full rounded-xl bg-indigo-600 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving
              ? "Saving & Generating Illustrations..."
              : `Save ${items.length} Words & Generate Images`}
          </button>
        </div>
      )}
    </main>
  );
}

export default function UploadVocabPage() {
  return (
    <ParentGate>
      <UploadVocabContent />
    </ParentGate>
  );
}