"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown, LayoutGrid, Leaf, ScrollText, ShoppingBasket, SlidersHorizontal, Sun } from "lucide-react";

/** The main areas, always visible. */
export const AREAS = [
  { href: "/app", label: "Overview" },
  { href: "/market", label: "Market" },
  { href: "/buyer", label: "Buyers" },
  { href: "/seller", label: "Sellers" },
  { href: "/certificates", label: "Certificates" },
] as const;

/** Detail and operator views, one click away under "More". */
export const MORE = [
  { href: "/hours", label: "Hours", note: "the week, hour by hour" },
  { href: "/plants", label: "Plants", note: "every plant's readings" },
  { href: "/decisions", label: "Decisions", note: "why each hour was bought or not" },
  { href: "/controls", label: "Controls", note: "budget, caps, signatures" },
  { href: "/audit", label: "Audit", note: "every agent's audit trail" },
  { href: "/docs", label: "Connect a meter", note: "Deye, push, Enode" },
] as const;

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export function Tabs({ waiting }: { waiting: number }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const moreOn = MORE.some((m) => isActive(path, m.href));
  const current = MORE.find((m) => isActive(path, m.href));
  useEffect(() => setOpen(false), [path]);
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
              </Link>
            </li>
          );
        })}
        <li className="relative" onMouseLeave={() => setOpen(false)}>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[14px] transition-[background-color,color,box-shadow] ${moreOn ? "nav-on font-medium" : "text-ink-2 hover:bg-sunk hover:text-ink"}`}
          >
            {current ? current.label : "More"}
            {waiting > 0 ? <span className={`num grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] ${moreOn ? "bg-white/25 text-white" : "bg-coral text-white"}`}>{waiting}</span> : null}
            <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open ? (
            <div className="absolute top-full left-0 z-40 pt-2">
              <ul className="w-64 rounded-[14px] border line bg-surface p-1.5 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.4)]">
                {MORE.map((m) => (
                  <li key={m.href}>
                    <Link href={m.href} className={`flex items-center justify-between rounded-[10px] px-3 py-2 text-[14px] transition-colors hover:bg-paper ${isActive(path, m.href) ? "text-ink" : "text-ink-2"}`}>
                      <span className="grid">
                        <span>{m.label}</span>
                        <span className="text-[11px] text-muted">{m.note}</span>
                      </span>
                      {m.href === "/controls" && waiting > 0 ? <span className="num grid h-[18px] min-w-[18px] place-items-center rounded-full bg-coral px-1 text-[11px] text-white">{waiting}</span> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </li>
      </ul>
    </nav>
  );
}

const DOCK = [
  { href: "/app", label: "Overview", Icon: LayoutGrid },
  { href: "/market", label: "Market", Icon: ShoppingBasket },
  { href: "/buyer", label: "Buyers", Icon: Leaf },
  { href: "/seller", label: "Sellers", Icon: Sun },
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
