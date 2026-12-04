"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

/** Light or dark. Remembered in this browser; the first visit follows the system setting. */
export function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const flip = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("cleanhour-theme", next ? "dark" : "light");
    } catch {}
    setDark(next);
  };
  const label = dark ? "Switch to light" : "Switch to dark";
  return (
    <button
      type="button"
      onClick={flip}
      aria-label={label}
      title={label}
      className="grid size-9 place-items-center rounded-[10px] border line bg-surface text-ink-2 transition-[color,background-color,transform] hover:text-ink active:scale-95"
    >
      {/* Both icons render; CSS picks one, so the button is right before hydration too. */}
      <Sun size={16} strokeWidth={1.6} aria-hidden="true" className="hidden [.dark_&]:block" />
      <Moon size={16} strokeWidth={1.6} aria-hidden="true" className="block [.dark_&]:hidden" />
    </button>
  );
}

/** Runs before paint so a dark-theme visitor never sees a flash of the light page. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("cleanhour-theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;
