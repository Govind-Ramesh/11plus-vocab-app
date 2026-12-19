"use client";

import { useState } from "react";
import { supabase } from "../lib/supabase";
import { useParentAuth } from "./ParentAuthProvider";

export default function ParentMfaPanel() {
  const { hasMfaFactor, signOutAllDevices, refreshAuthState } = useParentAuth();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleStartEnroll() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const { data, error: enrollErr } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Parent Authenticator",
      });
      if (enrollErr) throw enrollErr;

      const rawQr = data.totp.qr_code;
      setFactorId(data.id);
      setSecret(data.totp.secret);
      setQrSrc(
        rawQr.startsWith("data:")
          ? rawQr
          : `data:image/svg+xml;utf-8,${encodeURIComponent(rawQr)}`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start MFA setup.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmEnroll(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;

    setBusy(true);
    setError(null);
    try {
      const { data: challenge, error: challengeErr } =
        await supabase.auth.mfa.challenge({ factorId });
      if (challengeErr) throw challengeErr;

      const { error: verifyErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge.id,
        code: code.trim(),
      });
      if (verifyErr) throw verifyErr;

      setQrSrc(null);
      setSecret(null);
      setFactorId(null);
      setCode("");
      setStatus("✓ Authenticator app enabled! Your account is now protected by MFA.");
      await refreshAuthState();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-extrabold text-slate-900">
            {hasMfaFactor
              ? "🛡️ Authenticator MFA is Active"
              : "🔐 Parent Account Security"}
          </p>
          <p className="text-xs text-slate-500">
            {hasMfaFactor
              ? "Signing in requires both your password and a 6-digit app code."
              : "Optional: add a free authenticator app (Google Authenticator, 1Password, or Apple Passwords)."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!hasMfaFactor && !qrSrc && (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartEnroll}
              className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy ? "Loading..." : "Enable Authenticator MFA"}
            </button>
          )}
          <button
            type="button"
            onClick={() => signOutAllDevices()}
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
          >
            Sign Out All Devices
          </button>
        </div>
      </div>

      {status && (
        <p className="mt-2 text-xs font-semibold text-emerald-700">{status}</p>
      )}
      {error && (
        <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p>
      )}

      {qrSrc && (
        <form
          onSubmit={handleConfirmEnroll}
          className="mt-4 flex flex-col items-start gap-4 border-t border-slate-100 pt-4 sm:flex-row sm:items-center"
        >
          <img
            src={qrSrc}
            alt="TOTP setup QR code"
            className="h-36 w-36 rounded-xl border border-slate-200 bg-white p-2"
          />
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-800">
              1. Scan this QR code in your authenticator app.
            </p>
            {secret && (
              <p className="text-[11px] text-slate-500">
                Or enter manually:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-800">
                  {secret}
                </code>
              </p>
            )}
            <p className="text-xs font-bold text-slate-800">
              2. Enter the 6-digit code to activate:
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                className="w-28 rounded-xl border border-slate-300 px-3 py-1.5 text-center font-mono text-sm font-bold"
              />
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Activate
              </button>
              <button
                type="button"
                onClick={() => {
                  setQrSrc(null);
                  setSecret(null);
                  setFactorId(null);
                  setCode("");
                }}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}