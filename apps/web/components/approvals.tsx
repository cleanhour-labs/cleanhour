// Large buys waiting for the owner's signature, each checked on the ledger before Approve is offered.
// Used by Controls and the buyer page.
import { CircleCheck, Hourglass } from "lucide-react";
import { getNet } from "@/lib/data";
import { NET_INFO } from "@/lib/network";
import { readSchedule } from "@/lib/schedule";
import { dayShort, hh } from "@/lib/time";
import type { DataSet, Hour } from "@/lib/types";
import { allHours, kwh, price } from "@/lib/view";
import { ApproveButton } from "./approve-button";
import { CopyCode } from "./copy-code";
import { LedgerId } from "./ui";

export const waitingHours = (data: DataSet): Hour[] => allHours(data).filter((h) => h.decision.kind === "waiting");

export async function Approvals({ data }: { data: DataSet }) {
  const net = await getNet();
  const live = data.ids !== null;
  const waiting = waitingHours(data);
  const checks = await Promise.all(
    waiting.map(async (h) => {
      if (h.decision.kind !== "waiting" || !data.ids) return null;
      const a = data.ids.accounts;
      return readSchedule(net, {
        scheduleId: h.decision.scheduleId,
        serials: h.decision.serials,
        priceUSD: h.decision.priceUSD,
        collection: data.ids.collection,
        usdToken: data.ids.usdToken,
        buyer: a.buyer,
        sellers: [a.seller, ...(a.battery ? [a.battery] : [])],
        vault: data.approver?.vault,
      }).catch(() => null);
    }),
  );
  if (!waiting.length)
    return (
      <p className="flex items-center gap-2 text-[14px] text-muted">
        <CircleCheck size={16} strokeWidth={1.6} className="text-green" aria-hidden="true" /> Nothing to sign
      </p>
    );
  return (
    <ul className="space-y-3">
      {waiting.map((h, i) => {
        if (h.decision.kind !== "waiting") return null;
        const d = h.decision;
        const c = checks[i];
        return (
          <li key={h.id} className="waiting-card grid gap-4 rounded-[12px] py-4 pr-4 pl-5 md:grid-cols-[1fr_minmax(0,340px)] md:items-center">
            <div className="min-w-0">
              <p className="flex items-center gap-2.5 text-[15px] font-medium">
                <span className="waiting-pulse grid size-6 place-items-center rounded-full text-green" aria-hidden="true">
                  <Hourglass size={14} strokeWidth={1.8} />
                </span>
                {dayShort(h.date)}, {hh(h.lagos)}:00 · {d.plant}
                <span className="rounded-full bg-green-wash px-2 py-0.5 text-[11px] font-normal text-green">1 of 2 signed</span>
              </p>
              <p className="num mt-1 text-[12px] text-ink-2">
                {kwh(d.kWh)} kWh · {price(d.priceUSD)} USD · {d.serials.length} certificate{d.serials.length === 1 ? "" : "s"} · schedule <LedgerId id={d.scheduleId} kind="schedule" live={live} />
              </p>
              {c && !c.problem && !c.executed ? <p className="mt-1 text-[12px] text-muted">Checked on the ledger: these certificates to the buyer, paid from the vault, at this price.</p> : null}
            </div>
            <div>
              {c?.executed ? (
                <p className="text-[13px] text-green">Approved: the payment went through. The buyer retires it at the next hour.</p>
              ) : c?.problem ? (
                <p className="text-[13px] text-coral-text">Not offered for signing: {c.problem}.</p>
              ) : data.approver && c ? (
                <ApproveButton scheduleId={d.scheduleId} wallet={data.approver.wallet} net={net} explorer={NET_INFO[net].explorer} />
              ) : (
                <>
                  <p className="mb-1.5 text-[12px] text-muted">Sign with the vault key, from the operator console</p>
                  <CopyCode text={`pnpm approve-buy ${d.scheduleId}`} />
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
