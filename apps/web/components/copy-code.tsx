"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** A terminal command with a copy button. Copying is the only thing it does: signing stays in the operator console. */
export function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="mt-1 flex items-center gap-1 rounded-[8px] bg-ink py-1 pr-1 pl-3 text-paper">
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
        className="grid size-7 place-items-center rounded-[6px] text-paper/70 transition-colors hover:bg-paper/15 hover:text-paper"
      >
        {done ? <Check size={14} strokeWidth={1.8} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.6} aria-hidden="true" />}
      </button>
    </span>
  );
}
