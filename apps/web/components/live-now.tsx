// "Live now": what the plant's inverter is producing this minute (via Deye, refreshed every 5 minutes). Shown next to
// the certified hourly figures and clearly marked as not certified.
import { agoText, kwNow, type LivePower } from "@/lib/live-power";

export function LiveNow({ live, capacityKw }: { live: LivePower; capacityKw: number }) {
  const share = Math.min(1, live.watts / 1000 / Math.max(0.1, capacityKw));
  const stale = Date.now() - Date.parse(live.at) > 30 * 60_000;
  return (
    <section aria-label="Live output" className="panel mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className={`size-2.5 rounded-full ${stale ? "bg-ink/25" : "bg-green motion-safe:animate-pulse"}`} />
        <span className="text-[13px] text-muted">{stale ? "Last seen" : "Live now"}</span>
      </div>
      <p className="num text-[28px] leading-8 font-medium tracking-[-0.02em]">{kwNow(live.watts)}</p>
      <div className="min-w-[160px] flex-1">
        <div className="h-1.5 overflow-hidden rounded-full bg-sunk" aria-hidden="true">
          <div className="h-full rounded-full bg-green" style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        <p className="mt-1.5 text-[12px] leading-[18px] text-muted">
          {Math.round(share * 100)}% of {capacityKw} kW · from the inverter, reported {agoText(live.at)} · not certified: the hourly reading is
        </p>
      </div>
    </section>
  );
}
