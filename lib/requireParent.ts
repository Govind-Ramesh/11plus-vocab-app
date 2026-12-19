import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function requireParent(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Invalid session" }, { status: 401 }),
    };
  }

  const { data: aalData, error: aalErr } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel(token);

  if (
    aalErr ||
    (aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2")
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "MFA verification required" },
        { status: 403 }
      ),
    };
  }

  return { ok: true as const, user: userData.user, token };
}