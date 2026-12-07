import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter-tight";
import "@fontsource/instrument-serif/400-italic.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Odisha Scheme Finder",
  description: "Explore Odisha government schemes for education, health, housing, agriculture, and more. Find eligibility information and official application links.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" data-theme="dark" suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: `
        (() => {
          let saved;
          try { saved = localStorage.getItem("odisha-theme"); } catch {}
          const root = document.documentElement;
          const manual = saved === "light" || saved === "dark";
          root.dataset.theme = manual ? saved : "dark";
        })();
      ` }} />
    </head>
    <body>{children}</body>
  </html>;
}
