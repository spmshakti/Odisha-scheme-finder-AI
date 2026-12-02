import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

export const metadata: Metadata = {
  title: "Odisha Scheme Finder",
  description: "Explore Odisha government schemes for education, health, housing, agriculture, and more. Find eligibility information and official application links.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: `
        (() => {
          let saved;
          try { saved = localStorage.getItem("odisha-theme"); } catch {}
          const root = document.documentElement;
          const manual = saved === "light" || saved === "dark";
          root.dataset.theme = manual ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          if (manual) root.dataset.themeChoice = "manual";
        })();
      ` }} />
    </head>
    <body>{children}</body>
  </html>;
}
