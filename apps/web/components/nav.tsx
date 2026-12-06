"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgeCheck,
  CalendarCheck,
  Gauge,
  Grid3x3,
  LayoutGrid,
  Leaf,
  ListChecks,
  ScrollText,
  ShoppingBasket,
  SlidersHorizontal,
  SolarPanel,
  Sun,
} from "lucide-react";
import { useSide } from "./side-frame";

/** The areas, grouped by what each is for. Overview stands alone at the top. */
export const GROUPS = [
  { label: null, areas: [{ href: "/app", label: "Overview", Icon: LayoutGrid }] },
  {
    label: "Energy",
    areas: [
      { href: "/hours", label: "Hours", Icon: Grid3x3 },
      { href: "/proof", label: "Proof", Icon: CalendarCheck },
      { href: "/market", label: "Market", Icon: ShoppingBasket },
      { href: "/certificates", label: "Certificates", Icon: BadgeCheck },
      { href: "/plants", label: "Plants", Icon: SolarPanel },
      { href: "/docs", label: "Connect a meter", Icon: Gauge },
    ],
  },
  {
    label: "Agents",
    areas: [
      { href: "/buyer", label: "Buyers", Icon: Leaf },
      { href: "/seller", label: "Sellers", Icon: Sun },
    ],
  },
  {
    label: "Oversight",
    areas: [
      { href: "/decisions", label: "Decisions", Icon: ListChecks },
      { href: "/controls", label: "Controls", Icon: SlidersHorizontal },
      { href: "/audit", label: "Audit", Icon: ScrollText },
    ],
  },
] as const;

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** Desktop: the areas as a grouped list in the sidebar. Folded, it keeps the icons and names them on hover. */
export function SideNav({ waiting }: { waiting: number }) {
  const path = usePathname();
  const { closed } = useSide();
  return (
    <nav aria-label="Areas" className={`grid ${closed ? "gap-3" : "gap-4"}`}>
      {GROUPS.map((g, i) => (
        <div key={g.label ?? "top"} className="grid gap-0.5">
          {g.label && !closed ? <span className="px-2.5 pb-1 text-[12px] text-muted">{g.label}</span> : null}
          {closed && i > 0 ? <span aria-hidden="true" className="mx-2 mb-2 h-px bg-ink/[0.08]" /> : null}
          <ul className="grid gap-0.5">
            {g.areas.map(({ href, label, Icon }) => {
              const on = isActive(path, href);
              const count = href === "/controls" && waiting > 0 ? waiting : 0;
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={on ? "page" : undefined}
                    title={closed ? label : undefined}
                    className={`relative flex h-9 items-center rounded-[8px] border text-[14px] transition-[background-color,color,border-color] ${closed ? "justify-center" : "gap-2.5 px-2.5"} ${
                      on ? "border-ink/[0.08] bg-surface font-medium text-ink" : "border-transparent text-ink-2 hover:bg-ink/[0.04] hover:text-ink"
                    }`}
                  >
                    <Icon size={16} strokeWidth={1.6} aria-hidden="true" className={`shrink-0 ${on ? "text-ink" : "text-muted"}`} />
                    <span className={closed ? "sr-only" : "flex-1 truncate"}>{label}</span>
                    {count ? (
                      <span
                        className={`num grid place-items-center rounded-full bg-coral text-white ${
                          closed ? "absolute top-0.5 right-0.5 h-4 min-w-4 px-1 text-[10px]" : "h-[18px] min-w-[18px] px-1 text-[11px]"
                        }`}
                        aria-label={`${count} waiting`}
                      >
                        {count}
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
