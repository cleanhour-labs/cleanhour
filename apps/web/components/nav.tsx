"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, Leaf, ScrollText, ShoppingBasket, SlidersHorizontal, Sun } from "lucide-react";

/** The areas, grouped by what each is for. Overview stands alone at the top. */
export const GROUPS = [
  { label: null, areas: [{ href: "/app", label: "Overview" }] },
  {
    label: "Energy",
    areas: [
      { href: "/hours", label: "Hours" },
      { href: "/market", label: "Market" },
      { href: "/certificates", label: "Certificates" },
      { href: "/plants", label: "Plants" },
      { href: "/docs", label: "Connect a meter" },
    ],
  },
  {
    label: "Agents",
    areas: [
      { href: "/buyer", label: "Buyers" },
      { href: "/seller", label: "Sellers" },
    ],
  },
  {
    label: "Oversight",
    areas: [
      { href: "/decisions", label: "Decisions" },
      { href: "/controls", label: "Controls" },
      { href: "/audit", label: "Audit" },
    ],
  },
] as const;

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** Desktop: the areas as a grouped list in the sidebar. */
export function SideNav({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Areas" className="grid gap-4">
      {GROUPS.map((g) => (
        <div key={g.label ?? "top"} className="grid gap-0.5">
          {g.label ? <span className="px-2.5 pb-1 text-[12px] text-muted">{g.label}</span> : null}
          <ul className="grid gap-0.5">
            {g.areas.map((a) => {
              const on = isActive(path, a.href);
              return (
                <li key={a.href}>
                  <Link
                    href={a.href}
                    aria-current={on ? "page" : undefined}
                    className={`flex h-9 items-center gap-2 rounded-[8px] border px-2.5 text-[14px] transition-[background-color,color,border-color] ${
                      on ? "border-ink/[0.08] bg-surface font-medium text-ink" : "border-transparent text-ink-2 hover:bg-ink/[0.04] hover:text-ink"
                    }`}
                  >
                    <span className="flex-1">{a.label}</span>
                    {a.href === "/controls" && waiting > 0 ? (
                      <span className="num grid h-[18px] min-w-[18px] place-items-center rounded-full bg-coral px-1 text-[11px] text-white" aria-label={`${waiting} waiting`}>
                        {waiting}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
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
