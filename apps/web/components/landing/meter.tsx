"use client";
import { useEffect, useRef, useState } from "react";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** A figure whose digits roll like an electricity meter's when the value changes. */
export function Meter({ value, className = "" }: { value: string; className?: string }) {
  const chars = [...value];
  return (
    <span className={`num inline-flex items-baseline whitespace-nowrap ${className}`}>
      <span className="sr-only">{value}</span>
      {chars.map((c, i) => {
        const key = chars.length - i; // keyed from the right, so digits keep their place as the value grows
        return /\d/.test(c) ? (
          <span key={key} className="meter-digit" aria-hidden="true">
            <span className="meter-strip" style={{ transform: `translateY(-${Number(c)}em)` }}>
              {DIGITS.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={`s${key}`} aria-hidden="true">
            {c === " " ? " " : c}
          </span>
        );
      })}
    </span>
  );
}

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Rolls up from zero the first time it scrolls into view. Without JavaScript it shows the value. */
export function MeterOnView({ value, className }: { value: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight) return; // already on screen: leave it
    setShown(value.replace(/\d/g, "0"));
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setTimeout(() => setShown(value), 240);
        io.disconnect();
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [value]);
  return (
    <span ref={ref}>
      <Meter value={shown} className={className} />
    </span>
  );
}
