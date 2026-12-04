"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** A terminal command with a copy button. Copying is the only thing it does: signing stays in the operator console. */
export function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="flex items-center gap-1 rounded-[10px] border line bg-sunk py-1 pr-1 pl-3 text-ink">
      <span className="num text-[12px] text-muted select-none" aria-hidden="true">$</span>
      <code className="num flex-1 truncate text-[12px]">{text}</code>
      <button
        type="button"
        aria-label={done ? "Copied" : "Copy the command"}
        onClick={() => {
          navigator.clipboard?.writeText(text).then(
            () => {
              setDone(true);
              setTimeout(() => setDone(false), 1400);
            },
            () => undefined,
          );
        }}
        className={`grid size-7 place-items-center rounded-[7px] transition-colors ${done ? "text-green" : "text-muted hover:bg-surface hover:text-ink"}`}
      >
        {done ? <Check size={14} strokeWidth={1.8} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.6} aria-hidden="true" />}
      </button>
    </span>
  );
}
