"use client";

import Link from "next/link";
import { useParentAuth } from "./ParentAuthProvider";

export default function Navbar() {
  const { isParent, loading, signOut } = useParentAuth();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <nav className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-8">
        <Link href="/quiz" className="text-base font-extrabold text-indigo-600">
          11+ Vocab Builder
        </Link>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <Link
            href="/quiz"
            className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
          >
            Practice Quiz
          </Link>

          {!loading && isParent && (
            <>
              <Link
                href="/progress"
                className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
              >
                View Progress 📈
              </Link>
              <Link
                href="/upload"
                className="rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 sm:px-3 sm:text-sm"
              >
                + Upload Words
              </Link>
              <button
                type="button"
                onClick={() => signOut()}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
                title="Lock parent mode on this device"
              >
                🔓 Lock
              </button>
            </>
          )}

          {!loading && !isParent && (
            <Link
              href="/progress"
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
            >
              🔒 Parent
            </Link>
          )}
        </div>
      </nav>
    </header>
  );
}