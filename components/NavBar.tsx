"use client";

import Link from "next/link";
import { useParentAuth } from "./ParentAuthProvider";

export default function Navbar() {
  const { isParent, loading, signOut } = useParentAuth();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <nav className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-8 md:h-16 md:flex-nowrap md:py-0">
        {/* Left logo */}
        <Link
          href="/"
          className="relative block h-10 w-[96px] shrink-0 overflow-hidden sm:h-11 sm:w-[116px] md:h-11 md:w-[128px] lg:h-12 lg:w-[136px]"
        >
          <img
            src="/applogo.png"
            alt="11+ Exam Training App"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[72px] w-auto max-w-none -translate-x-1/2 -translate-y-1/2 sm:h-[86px] md:h-[94px] lg:h-[100px]"
          />
        </Link>

        {/* Right menu */}
        <div className="flex items-center justify-end gap-1.5 sm:gap-2">
          <Link
            href="/quiz"
            className="whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
          >
            Practice Quiz
          </Link>

          {!loading && isParent && (
            <>
              <Link
                href="/progress"
                className="hidden whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 md:inline-block"
              >
                View Progress 📈
              </Link>
              <Link
                href="/upload"
                className="hidden whitespace-nowrap rounded-lg bg-indigo-50 px-3 py-1.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 md:inline-block"
              >
                + Upload Words
              </Link>
              <button
                type="button"
                onClick={() => signOut()}
                className="whitespace-nowrap rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
                title="Lock parent mode on this device"
              >
                🔓 Lock
              </button>
            </>
          )}

          {!loading && !isParent && (
            <Link
              href="/progress"
              className="whitespace-nowrap rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
            >
              🔒 Parent
            </Link>
          )}
        </div>

        {/* Extra parent links on mobile/small tablets */}
        {!loading && isParent && (
          <div className="flex w-full items-center justify-center gap-2 border-t border-slate-100 pt-2 md:hidden">
            <Link
              href="/progress"
              className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              View Progress 📈
            </Link>
            <Link
              href="/upload"
              className="whitespace-nowrap rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              + Upload Words
            </Link>
          </div>
        )}
      </nav>
    </header>
  );
}