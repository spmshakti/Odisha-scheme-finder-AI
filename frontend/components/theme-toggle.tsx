"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "./ui";

export function ThemeToggle() {
  function toggleTheme() {
    const root = document.documentElement;
    const nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = nextTheme;
    try {
      localStorage.setItem("odisha-theme", nextTheme);
    } catch {
      // The theme still works for this page if storage is blocked.
    }
  }

  return <Button type="button" variant="ghost" className="theme-toggle" onClick={toggleTheme}>
    <span className="theme-to-dark"><Moon size={17} aria-hidden="true" /><span className="theme-label">Dark mode</span></span>
    <span className="theme-to-light"><Sun size={17} aria-hidden="true" /><span className="theme-label">Light mode</span></span>
  </Button>;
}
