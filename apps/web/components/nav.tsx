"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Grid3x3, LayoutGrid, ListChecks, ScrollText, SlidersHorizontal } from "lucide-react";
import type { Source } from "@/lib/types";

export const AREAS = [
  { href: "/app", label: "Overview" },
  { href: "/hours", label: "Hours" },
  { href: "/plants", label: "Plants" },
  { href: "/decisions", label: "Decisions" },
  { href: "/certificates", label: "Certificates" },
  { href: "/controls", label: "Controls" },
  { href: "/audit", label: "Audit" },
] as const;

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export function Tabs({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Areas" className="hidden md:block">
      <ul className="flex flex-wrap items-center gap-1 rounded-full border line bg-surface p-1">
        {AREAS.map((a) => {
          const on = isActive(path, a.href);
          return (
            <li key={a.href}>
              <Link
                href={a.href}
                aria-current={on ? "page" : undefined}
                className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-[14px] font-medium transition-colors ${on ? "bg-ink text-paper" : "text-ink-2 hover:bg-sunk"}`}
              >
                {a.label}
                {a.href === "/controls" && waiting > 0 ? (
                  <span className={`num rounded-full px-1.5 text-[11px] ${on ? "bg-coral text-ink" : "bg-coral-wash text-coral-text"}`}>{waiting}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const DOCK = [
  { href: "/app", label: "Overview", Icon: LayoutGrid },
  { href: "/hours", label: "Hours", Icon: Grid3x3 },
  { href: "/decisions", label: "Decisions", Icon: ListChecks },
  { href: "/controls", label: "Controls", Icon: SlidersHorizontal },
  { href: "/audit", label: "Audit", Icon: ScrollText },
] as const;

/** Floating ink dock. On phones it is the navigation; on wider screens it repeats the main areas. */
export function Dock({ waiting, source }: { waiting: number; source: Source }) {
  const path = usePathname();
  return (
    <nav aria-label="Quick areas" className="fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
      <div className="flex items-center gap-1 rounded-full bg-ink p-1.5 text-paper shadow-[0_12px_32px_rgb(21_22_26/0.28)]">
        {DOCK.map(({ href, label, Icon }) => {
          const on = isActive(path, href);
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={on ? "page" : undefined}
              title={label}
              className={`relative grid size-11 place-items-center rounded-full transition-colors ${on ? "bg-paper/15" : "hover:bg-paper/10"}`}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              {href === "/controls" && waiting > 0 ? (
                <span className="num absolute -top-0.5 right-0 grid size-4 place-items-center rounded-full bg-coral text-[10px] text-ink">{waiting}</span>
              ) : null}
              {on ? <span className="absolute bottom-1 size-1 rounded-full bg-leaf" aria-hidden="true" /> : null}
            </Link>
          );
        })}
        <span className="mx-1 hidden h-6 w-px bg-paper/20 sm:block" aria-hidden="true" />
        <div className="hidden items-center rounded-full bg-paper/10 p-1 text-[13px] sm:flex" role="group" aria-label="Data source">
          <span className={`rounded-full px-3 py-1.5 ${source === "sample" ? "bg-paper font-medium text-ink" : "text-paper/60"}`}>Sample</span>
          <span
            className={`rounded-full px-3 py-1.5 ${source === "testnet" ? "bg-paper font-medium text-ink" : "text-paper/60"}`}
            title={source === "testnet" ? "Reading Hedera testnet" : "Testnet reading starts once the topic ids are configured"}
          >
            Testnet
          </span>
        </div>
      </div>
    </nav>
  );
}
