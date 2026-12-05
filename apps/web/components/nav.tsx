"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Grid3x3, LayoutGrid, ListChecks, ScrollText, SlidersHorizontal } from "lucide-react";

export const AREAS = [
  { href: "/app", label: "Overview" },
  { href: "/buyer", label: "Buyer" },
  { href: "/seller", label: "Seller" },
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
    <nav aria-label="Areas" className="hidden lg:block">
      <ul className="flex items-center gap-1">
        {AREAS.map((a) => {
          const on = isActive(path, a.href);
          return (
            <li key={a.href}>
              <Link
                href={a.href}
                aria-current={on ? "page" : undefined}
                className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[14px] transition-[background-color,color,box-shadow] ${on ? "nav-on font-medium" : "text-ink-2 hover:bg-sunk hover:text-ink"}`}
              >
                {a.label}
                {a.href === "/controls" && waiting > 0 ? (
                  <span className={`num grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] ${on ? "bg-white/25 text-white" : "bg-coral text-white"}`}>{waiting}</span>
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

/** Phones only: the main areas as an ink bar at the bottom. */
export function Dock({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Areas" className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:hidden">
      <div className="flex items-center gap-1 rounded-[16px] bg-ink p-1 text-paper shadow-[0_8px_24px_rgb(21_22_26/0.2)]">
        {DOCK.map(({ href, label, Icon }) => {
          const on = isActive(path, href);
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={on ? "page" : undefined}
              className={`relative grid size-11 place-items-center rounded-[12px] transition-colors ${on ? "nav-on" : "text-paper/70 hover:bg-paper/10"}`}
            >
              <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
              {href === "/controls" && waiting > 0 ? <span className="absolute top-2 right-2 size-1.5 rounded-full bg-coral" aria-hidden="true" /> : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
