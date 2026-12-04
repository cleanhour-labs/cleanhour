"use client";
// Landing motion: a nav that gains a hairline once the page scrolls, and a deck of sticky cards where
// the card underneath settles back (scale 0.96, a little darker) as the next one covers it.
import { useEffect, useRef, useState } from "react";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function LandingNav({ children }: { children: React.ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return <header className={`lnav ${scrolled ? "is-scrolled" : ""}`}>{children}</header>;
}

export function Deck({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || reduced()) return;
    const cards = [...root.querySelectorAll<HTMLElement>(".dcard")];
    if (cards.length < 2) return;
    let ticking = false;
    const update = () => {
      ticking = false;
      const sticky = getComputedStyle(cards[0]).position === "sticky";
      cards.forEach((c, i) => {
        const next = cards[i + 1];
        let p = 0;
        if (sticky && next) {
          const gap = next.getBoundingClientRect().top - c.getBoundingClientRect().top;
          p = Math.min(1, Math.max(0, 1 - gap / c.offsetHeight)); // 0 apart, 1 fully covered
        }
        c.style.setProperty("--cover", p.toFixed(3));
      });
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    update();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
