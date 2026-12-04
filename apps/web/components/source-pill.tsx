import type { Source } from "@/lib/types";

/** Says on every screen whether the figures are sample data or read from Hedera testnet. */
export function SourcePill({ source, detail }: { source: Source; detail?: string }) {
  const sample = source === "sample";
  return (
    <span className="inline-flex items-center gap-2 rounded-full border line bg-surface px-3 py-1.5 text-[13px] font-medium whitespace-nowrap">
      <span className={`size-2 rounded-full ${sample ? "bg-ink" : "bg-green"}`} aria-hidden="true" />
      {sample ? "Sample data" : "Hedera testnet"}
      {detail ? <span className="font-normal text-muted">{detail}</span> : null}
    </span>
  );
}
