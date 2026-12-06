// How an audit entry reads in one line, and its colour. Shared by the Audit, Buyer and Seller pages.
import type { AuditEntry } from "./types.ts";

export function summary(e: AuditEntry): string {
  const d = e.data;
  const s = (k: string) => (d[k] === undefined || d[k] === null || typeof d[k] === "object" ? "" : String(d[k]));
  const list = (k: string) => (Array.isArray(d[k]) ? (d[k] as unknown[]).filter((x) => typeof x === "string" || typeof x === "number").map(String) : []);
  const serials = () => {
    const xs = list("serials").length ? list("serials") : s("serial") ? [s("serial")] : [];
    return xs.length > 3 ? `#${xs[0]} and ${xs.length - 1} more` : xs.map((x) => `#${x}`).join(", ");
  };
  const usd = (k: string) => (s(k) ? `${s(k)} USD` : "");
  switch (e.type) {
    case "mint": {
      const chunks = Array.isArray(d.chunks) ? (d.chunks as { serial?: unknown }[]).map((c) => c?.serial).filter((x) => Number.isInteger(x)) : [];
      const first = chunks.length ? `#${chunks[0]}${chunks.length > 1 ? ` to #${chunks.at(-1)}` : ""}` : `#${s("serial")}`;
      return `Minted ${first}: ${s("plant")} ${s("hour")}, ${s("kWh")} kWh`;
    }
    case "deliver":
      return `Delivered ${serials()} to ${s("to")}`;
    case "burn":
      return `Burned ${serials()}`;
    case "reject":
      if (e.topic === "issuer") return `Rejected ${s("plant")} ${s("hour")}: ${s("reason")}`;
      return `Refused ${s("offerId") || serials()}: ${list("reasons").join("; ") || s("reason")}`;
    case "untrusted-note":
      return `Note on ${s("offerId")}, kept as data: "${s("note").slice(0, 80)}"`;
    case "buy":
      return `Bought ${serials()} for ${usd("price")}`;
    case "sold":
      return `Sold #${s("serial")} for ${usd("price")}`;
    case "schedule.create":
      return `Schedule ${s("scheduleId")} created for ${s("hour")}, ${usd("priceUSD") || usd("price")}`;
    case "schedule.waiting":
      return `Schedule ${s("scheduleId")} for ${s("hour") || serials()} awaits a signature, ${usd("priceUSD") || usd("price")}`;
    case "schedule.approved":
      return `Schedule ${s("scheduleId")} signed by ${s("by").startsWith("wallet") ? `the owner's ${s("by")}` : "a person"}`;
    case "vault.approver":
      return `Large buys now need the wallet ${s("approver")} (vault ${s("vault")})`;
    case "float.topup":
      return `Topped up its fee float with ${usd("amount")}`;
    case "bid":
      return `Bid ${usd("bidUSD")} (${s("premiumPct")}% over asking ${usd("askUSD")}, worth up to ${usd("valueUSD")}): ${s("why").slice(0, 110)}`;
    case "weather.bought":
      return `Bought WeatherXM weather for ${s("lat")}, ${s("lon")} on ${s("date")} (${s("hours")} hours, ${usd("costUSD")} over x402 on Base)`;
    case "lost":
      return `Lost ${s("hour")} to another buyer's earlier accept (${serials()}, ${usd("priceUSD")}): ${s("reason").slice(0, 90)}`;
    case "treasury.withdraw":
      return `${usd("amount")} returned to ${s("to")}`;
    case "allowance.changed":
      return Number(s("usd")) > 0 ? `Spending limit set to ${s("usd")} USDC (${s("days")} days)` : "Spending stopped: its allowance is now 0";
    case "plant.created": {
      const sp = (d.spec ?? {}) as Record<string, unknown>;
      const m = (d.meter ?? {}) as Record<string, unknown>;
      return `Plant ${s("name")} added: ${String(sp.capacityKw ?? "?")} kW ${String(sp.tech ?? "")} in ${String(sp.place ?? "Lagos")}, meter ${String(m.source ?? "?")}`;
    }
    case "issue.skip":
      return `Waited: ${s("why")}`;
    case "agent.created":
      return `Agent ${s("name")} created and funded with ${d.funded && typeof d.funded === "object" ? `${String((d.funded as Record<string, unknown>).usd ?? "")} test USD` : "test USD"}`;
    case "vault.fund":
      return `Vault funded with ${usd("amount")}`;
    case "budget.set":
      return `Spending allowance set to ${usd("allowance")}`;
    case "retire.return":
      return `Returned ${serials()} to retire for ${s("claim")}`;
    case "retire.burned":
      return `Retired ${serials()} for ${s("claim")}`;
    case "book":
      return `${s("hour") || s("day")}: ${s("action")}${d.clean === true ? ", clean" : d.clean === false ? ", dirty" : ""}${s("why") ? `. ${s("why")}` : ""}`;
    case "plan":
      return `Plan for ${s("day")}: ${Array.isArray(d.shifts) ? d.shifts.length : 0} jobs moved`;
    case "plan.shift":
      return `Moved ${s("job")} from ${s("from")} to ${s("to")}`;
    case "storage.charge":
      return `Charged ${s("plant")} with ${serials()}: ${s("kWh")} kWh in, ${s("stored")} kWh stored, ${s("socAfter")} kWh held`;
    case "storage.discharge":
      return `${s("plant")} discharged ${s("kWh")} kWh for ${s("hour")}, ${s("socAfter")} kWh left`;
    case "coverage":
      return `${s("day")}: ${s("cleanHours")} clean hours, ${s("matchedShare")}% matched, baseline ${s("baselineMatchedShare")}%`;
    case "rate":
      return `USDC to naira rate ${s("usdcNgn")} from ${s("source")}`;
    case "budget.resize":
      return `Daily cap set to ${usd("capUSD")} (₦${s("budgetNGN")})`;
    case "issue.request":
      return `Asked the issuer to certify ${list("hours").length || ""} ${s("plant")} hours`;
    case "explain":
      return `"${s("text").slice(0, 140)}"`;
    default:
      return JSON.stringify(d).slice(0, 120);
  }
}

/** A colour per kind of event, so a page of entries scans by type. */
export function typeTone(type: string): string {
  if (type === "reject" || type === "untrusted-note") return "bg-coral-wash text-coral-text";
  if (type === "buy" || type === "sold" || type.startsWith("retire") || type === "burn") return "bg-green-wash text-green";
  if (type.startsWith("schedule")) return "bg-green-wash/60 text-green";
  if (type === "mint" || type === "deliver" || type.startsWith("storage")) return "bg-sun/20 text-ink";
  return "bg-sunk text-ink-2";
}
