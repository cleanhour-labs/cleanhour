import type { Source } from "@/lib/types";

/** Where the figures come from, as one quiet line: sample data or the Hedera network read. */
export function SourcePill({ source }: { source: Source }) {
  const sample = source === "sample";
  return (
    <span className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap text-ink-2">
      <span className={`size-1.5 rounded-full ${sample ? "bg-muted" : source === "mainnet" ? "bg-coral" : "bg-green"}`} aria-hidden="true" />
      {sample ? "Sample data" : source === "mainnet" ? "Hedera mainnet" : "Hedera testnet"}
    </span>
  );
}
