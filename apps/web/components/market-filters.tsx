"use client";
// One compact toolbar for a list: a segmented choice (with colour dots), dropdowns and switches. Every choice is in
// the URL, so a filtered view can be shared and the server renders it.
import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, X } from "lucide-react";

export interface Segment {
  value: string; // "" = all
  label: string;
  dot?: "green" | "coral" | "muted";
  count?: number;
}
export interface SelectSpec {
  param: string;
  label: string; // shown when nothing is picked, e.g. "All plants"
  options: { value: string; label: string; count?: number }[];
}
export interface SwitchSpec {
  param: string;
  label: string;
  value: string; // the value set when on
}

export function FilterBar({ segment, selects = [], switches = [] }: { segment?: { param: string; options: Segment[] }; selects?: SelectSpec[]; switches?: SwitchSpec[] }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    const s = p.toString();
    start(() => router.replace(s ? `${path}?${s}` : path, { scroll: false }));
  };
  const keys = [segment?.param, ...selects.map((x) => x.param), ...switches.map((x) => x.param)].filter(Boolean) as string[];
  const any = keys.some((k) => params.get(k));
  const clear = () => {
    const p = new URLSearchParams(params.toString());
    for (const k of keys) p.delete(k);
    const s = p.toString();
    start(() => router.replace(s ? `${path}?${s}` : path, { scroll: false }));
  };
  return (
    <div className={`filter-bar mb-4 ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
      {segment ? (
        <div role="radiogroup" className="seg">
          {segment.options.map((o) => {
            const on = (params.get(segment.param) ?? "") === o.value;
            return (
              <button key={o.value || "all"} type="button" role="radio" aria-checked={on} onClick={() => set(segment.param, o.value)} className={on ? "seg-on" : ""}>
                {o.dot ? <span className={`seg-dot seg-dot-${o.dot}`} aria-hidden="true" /> : null}
                {o.label}
                {o.count !== undefined ? <span className="num seg-count">{o.count}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {selects.map((sel) => (
        <label key={sel.param} className={`pick ${params.get(sel.param) ? "pick-on" : ""}`}>
          <span className="sr-only">{sel.label}</span>
          <select value={params.get(sel.param) ?? ""} onChange={(e) => set(sel.param, e.target.value)}>
            <option value="">{sel.label}</option>
            {sel.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
                {o.count !== undefined ? ` (${o.count})` : ""}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      ))}
      {switches.map((sw) => {
        const on = params.get(sw.param) === sw.value;
        return (
          <button key={sw.param} type="button" role="switch" aria-checked={on} onClick={() => set(sw.param, on ? "" : sw.value)} className={`switch ${on ? "switch-on" : ""}`}>
            <span className="switch-knob" aria-hidden="true" />
            {sw.label}
          </button>
        );
      })}
      {any ? (
        <button type="button" onClick={clear} className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-ink">
          <X size={13} /> Clear
        </button>
      ) : null}
    </div>
  );
}
