"use client";
import { useEffect, useRef, useState } from "react";

/** Arms a .flow block once scripts run, then reveals its steps and bars when it scrolls into view. */
export function Reveal({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [state, setState] = useState<"idle" | "armed" | "visible">("idle");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.9) return; // already in view on load: no reveal needed
    setState("armed");
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setState("visible");
        io.disconnect();
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const cls = state === "armed" ? "is-armed" : state === "visible" ? "is-armed is-visible" : "";
  return (
    <section ref={ref} id={id} className={`flow ${cls} ${className}`}>
      {children}
    </section>
  );
}
