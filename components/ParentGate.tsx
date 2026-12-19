"use client";

import { useState } from "react";
import { supabase } from "../lib/supabase";
import { useParentAuth } from "./ParentAuthProvider";

export default function ParentGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isParent, needsMfa, loading, signIn, signOut, refreshAuthState } =
    useParentAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="mx-auto max-w-md p-8 text-center text-sm text-slate-500">
        Checking parent access...
      </div>
    );
  }

  if (isParent) return <>{children}</>;

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await signIn(email, password);
    if (res.error) setError(res.error);
    setPassword("");
    setSubmitting(false);
  }

  async function handleMfaVerify(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const { data: factors, error: listErr } =
        await supabase.auth.mfa.listFactors();
      if (listErr) throw listErr;

      const totpFactor = factors?.totp?.find((f) => f.status === "verified");
      if (!totpFactor) {
        throw new Error("No verified authenticator app found for this account.");
      }

      const { data: challenge, error: challengeErr } =
        await supabase.auth.mfa.challenge({ factorId: totpFactor.id });
      if (challengeErr) throw challengeErr;

      const { error: verifyErr } = await supabase.auth.mfa.verify({
        factorId: totpFactor.id,
        challengeId: challenge.id,
        code: totpCode.trim(),
      });
      if (verifyErr) throw verifyErr;

      setTotpCode("");
      await refreshAuthState();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Invalid verification code."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (needsMfa) {
    return (
      <div className="mx-auto mt-12 max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
          🔐 Two-Step Verification
        </p>
        <h1 className="mt-1 text-xl font-extrabold text-slate-900">
          Enter 6-digit code
        </h1>
        <p className="mt-1 text-xs text-slate-500">
          Open your authenticator app (e.g. Google Authenticator or 1Password).
        </p>

        <form onSubmit={handleMfaVerify} className="mt-4 space-y-3">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            required
            autoComplete="one-time-code"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
            placeholder="123456"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-center font-mono text-lg font-bold tracking-widest"
          />
          {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
          <button
            type="submit"
            disabled={submitting || totpCode.length !== 6}
            className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? "Verifying..." : "Verify & Unlock"}
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            className="w-full py-1 text-xs font-semibold text-slate-500 hover:underline"
          >
            Cancel &amp; Sign Out
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="mx-auto mt-12 max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
        🔒 Parent Access Only
      </p>
      <h1 className="mt-1 text-xl font-extrabold text-slate-900">
        Sign in to continue
      </h1>

      <form
        onSubmit={handlePasswordSubmit}
        autoComplete="off"
        className="mt-4 space-y-3"
      >
        <input
          type="email"
          required
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Parent email"
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
        />
        <input
          type="password"
          required
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
        />
        {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {submitting ? "Signing in..." : "Unlock Parent View"}
        </button>
      </form>
      <p className="mt-3 text-[11px] text-slate-400">
        On a shared tablet, decline any prompt to save this password.
      </p>
    </div>
  );
}