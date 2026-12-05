"use client";
// The product window on desktop: the sidebar column and the content column. The sidebar folds to a 68px icon rail
// and opens again from the button at its top or with the [ key. The choice is kept in a cookie for a year.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { SIDE_COOKIE } from "@/lib/side";

const Side = createContext<{ closed: boolean; toggle: () => void }>({ closed: false, toggle: () => {} });

export const useSide = () => useContext(Side);

export function SideFrame({ closed: initial, children }: { closed: boolean; children: React.ReactNode }) {
  const [closed, setClosed] = useState(initial);
  const toggle = useCallback(() => {
    setClosed((c) => !c);
  }, []);

  useEffect(() => {
    document.cookie = `${SIDE_COOKIE}=${closed ? "closed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }, [closed]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      toggle();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [toggle]);

  return (
    <Side.Provider value={{ closed, toggle }}>
      <div
        data-side={closed ? "closed" : "open"}
        className={`group/side min-h-dvh bg-paper md:min-h-0 md:rounded-[var(--radius-window)] md:border md:border-ink/[0.06] lg:grid lg:min-h-[calc(100dvh-3rem)] lg:transition-[grid-template-columns] lg:duration-200 lg:ease-out motion-reduce:transition-none ${
          closed ? "lg:grid-cols-[68px_minmax(0,1fr)]" : "lg:grid-cols-[240px_minmax(0,1fr)]"
        }`}
      >
        {children}
      </div>
    </Side.Provider>
  );
}

/** Folds or opens the sidebar. */
export function SideToggle() {
  const { closed, toggle } = useSide();
  const label = closed ? "Expand sidebar" : "Collapse sidebar";
  const Icon = closed ? PanelLeftOpen : PanelLeftClose;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      aria-expanded={!closed}
      aria-controls="sidebar"
      title={`${label} ( [ )`}
      className="grid size-8 shrink-0 place-items-center rounded-[8px] text-muted transition-colors hover:bg-ink/[0.04] hover:text-ink"
    >
      <Icon size={16} strokeWidth={1.6} aria-hidden="true" />
    </button>
  );
}
