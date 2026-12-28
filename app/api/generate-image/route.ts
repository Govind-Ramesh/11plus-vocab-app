import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireParent } from "../../../lib/requireParent";
import { checkBotId } from "botid/server";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const { isBot, classificationCategory } = await checkBotId();
  if (isBot) {
    console.warn("Blocked by BotID", { classificationCategory });
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }
  try {
    const auth = await requireParent(req);
    if (!auth.ok) return auth.response;

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!accountId || !apiToken) {
      return NextResponse.json(
        { error: "Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN in .env.local." },
        { status: 500 }
      );
    }

    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json(
        { error: "Missing Supabase environment variables in .env.local." },
        { status: 500 }
      );
    }

    const body = await req.json();
    const word = String(body.word || "").trim().toLowerCase();
    const imagePrompt = String(body.image_prompt || "").trim();

    if (!word || !imagePrompt) {
      return NextResponse.json(
        { error: "Both 'word' and 'image_prompt' are required." },
        { status: 400 }
      );
    }

    // 1. Generate illustration using Cloudflare Workers AI (Flux-1-Schnell)
    const cfResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: `${imagePrompt}, warm children's storybook illustration, bright colours, clear simple scene, no text or letters`,
          steps: 4,
        }),
      }
    );

    if (!cfResponse.ok) {
      const errText = await cfResponse.text();
      return NextResponse.json(
        { error: `Cloudflare AI error (${cfResponse.status}): ${errText}` },
        { status: 502 }
      );
    }

    const contentType = cfResponse.headers.get("content-type") || "";
    let imageBuffer: Buffer;

    if (contentType.includes("application/json")) {
      const cfJson = await cfResponse.json();
      const base64Image = cfJson?.result?.image;
      if (!base64Image) {
        return NextResponse.json(
          { error: "Cloudflare AI did not return image data." },
          { status: 502 }
        );
      }
      imageBuffer = Buffer.from(base64Image, "base64");
    } else {
      imageBuffer = Buffer.from(await cfResponse.arrayBuffer());
    }

    // 2. Create per-request Supabase client with the verified parent Bearer token
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: {
        headers: {
          Authorization: `Bearer ${auth.token}`,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // Upload image to Supabase Storage bucket 'vocab-images'
    const safeFileName = `${word.replace(/[^a-z0-9_-]/g, "_")}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from("vocab-images")
      .upload(safeFileName, imageBuffer, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (uploadError) {
      return NextResponse.json(
        { error: `Storage upload error: ${uploadError.message}` },
        { status: 500 }
      );
    }

    // 3. Get the permanent public URL and save it to the vocabulary_words row(s)
    const { data: publicUrlData } = supabase.storage
      .from("vocab-images")
      .getPublicUrl(safeFileName);

    const imageUrl = publicUrlData.publicUrl;

    const { error: dbError } = await supabase
      .from("vocabulary_words")
      .update({ image_url: imageUrl })
      .eq("word", word);

    if (dbError) {
      return NextResponse.json(
        { error: `Database update error: ${dbError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ word, image_url: imageUrl });
  } catch (err: unknown) {
    console.error("Image generation error:", err);
    const message = err instanceof Error ? err.message : "Failed to generate image.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}