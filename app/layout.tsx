import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "11+ Vocabulary Trainer",
  description: "Upload vocabulary lists and practice 11+ words and synonyms",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <header className="border-b border-slate-200 bg-white">
          <nav className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3 sm:px-8">
            <Link href="/quiz" className="text-base font-extrabold text-indigo-600">
              11+ Vocab Builder
            </Link>
            <div className="flex gap-2">
              <Link
                href="/quiz"
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Practice Quiz
              </Link>
              <Link
                href="/upload"
                className="rounded-lg bg-indigo-50 px-3 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                + Upload Words
              </Link>
            </div>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}