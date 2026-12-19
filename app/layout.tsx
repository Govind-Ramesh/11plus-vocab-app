import type { Metadata } from "next";
import "./globals.css";
import { ParentAuthProvider } from "../components/ParentAuthProvider";
import Navbar from "../components/NavBar";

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
        <ParentAuthProvider>
          <Navbar />
          {children}
        </ParentAuthProvider>
      </body>
    </html>
  );
}