"use client";
// Add a plant: name, solar or wind, size and area (Lagos zone, rounded), then how its meter reports. We create its
// seller agent, meter topic and ENS name; it reads, gets certified and sells every hour from then on.
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, Check, Sun, Wind } from "lucide-react";
import { EnodeMark } from "@/components/enode-mark";
import { NeedsPrivy } from "@/components/privy-root";
import { usePrivyWallet } from "@/lib/privy-wallet";

/** Public area centres (rounded): the exact address is never asked for. */
const AREAS: [string, number, number][] = [
  ["Lekki", 6.45, 3.54],
  ["Ajah", 6.47, 3.58],
  ["Victoria Island", 6.43, 3.42],
  ["Ikoyi", 6.45, 3.43],
  ["Yaba", 6.51, 3.38],
  ["Surulere", 6.5, 3.35],
  ["Ikeja", 6.6, 3.35],
  ["Ikorodu", 6.62, 3.51],
  ["Epe", 6.58, 3.98],
  ["Badagry", 6.42, 2.89],
];

type Source = "sim" | "push" | "deye";
const SOURCES: Record<Source, { title: string; text: string; trust: string }> = {
  deye: { title: "My Deye inverter", text: "Share your station with the Cleanhour Deye account in the Deye app, then enter the station id. We read it from Deye's cloud.", trust: "vendor-verified" },
  push: { title: "My meter sends readings", text: "Any meter, Home Assistant or a script sends one number an hour to your plant's address with a private token.", trust: "self-reported" },
  sim: { title: "Simulate it for now", text: "Readings follow the real weather at its area times its size. Good to try the market; test network only.", trust: "simulated" },
};

function PlantFormInner({ net, shareAccount }: { net: "testnet" | "mainnet"; shareAccount: string | null }) {
  const w = usePrivyWallet();
  const router = useRouter();
  const allowed: Source[] = net === "testnet" ? ["sim", "push", "deye"] : ["deye"];
  const [name, setName] = useState("");
  const [tech, setTech] = useState<"solar" | "wind">("solar");
  const [cap, setCap] = useState("5");
  const [area, setArea] = useState(0);
  const [source, setSource] = useState<Source>(allowed[0]);
  const [station, setStation] = useState("");
  const [invite, setInvite] = useState("");
  const [state, setState] = useState<{ k: "idle" | "busy" | "error"; msg?: string }>({ k: "idle" });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!w.authenticated) return w.login();
    try {
      setState({ k: "busy", msg: "Creating its seller agent and meter on Hedera" });
      const [place, lat, lon] = AREAS[area];
      const r = await w.call<{ name: string; pushToken?: string }>("join/seller", {
        invite,
        plant: { name, tech, capacityKw: Number(cap), lat, lon, place, source, ...(source === "deye" ? { stationId: station } : {}) },
      });
      // The push token is shown once, on the plant page, then forgotten by this browser.
      if (r.pushToken) sessionStorage.setItem(`push:${r.name}`, r.pushToken);
      router.push(`/seller/${r.name}?new=1`);
    } catch (err) {
      setState({ k: "error", msg: ((err as Error).message ?? String(err)).slice(0, 200) });
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="grid gap-5">
        <section className="panel grid gap-4 p-5 md:p-6">
          <h2 className="panel-title">Your plant</h2>
          <label className="field">
            Name
            <input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24))} placeholder="ade-roof" autoComplete="off" required />
            <small>Its seller agent and ENS name: {name || "name"}.{net === "testnet" ? "test." : ""}cleanhour.eth</small>
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="field">
              Type
              <div className="flex gap-2">
                {(["solar", "wind"] as const).map((t) => (
                  <button key={t} type="button" onClick={() => setTech(t)} className={`inline-flex h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border text-[14px] ${tech === t ? "border-ink/40 bg-paper text-ink" : "line text-ink-2"}`}>
                    {t === "solar" ? <Sun size={15} /> : <Wind size={15} />} {t}
                  </button>
                ))}
              </div>
            </div>
            <label className="field">
              Size (kW)
              <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, "").slice(0, 6))} required />
            </label>
            <label className="field">
              Area (Lagos)
              <select value={area} onChange={(e) => setArea(Number(e.target.value))} className="h-[42px] rounded-[10px] border line bg-paper px-3 text-[15px] text-ink">
                {AREAS.map(([n], i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <small className="text-[12px] text-muted">Only the area is published (2-decimal location). The issuer checks every reading against the weather there and this size.</small>
        </section>

        <section className="panel grid gap-3 p-5 md:p-6">
          <h2 className="panel-title">Its meter</h2>
          {allowed.map((k) => (
            <label key={k} className={`flex cursor-pointer gap-3 rounded-[12px] border p-4 ${source === k ? "border-ink/40 bg-paper" : "line"}`}>
              <input type="radio" name="source" checked={source === k} onChange={() => setSource(k)} className="mt-1" />
              <span>
                <span className="block text-[14px]">
                  {SOURCES[k].title} <span className="ml-1 text-[11px] text-muted">{SOURCES[k].trust}</span>
                </span>
                <span className="block text-[12px] text-muted">{SOURCES[k].text}</span>
              </span>
            </label>
          ))}
          <div className="flex cursor-not-allowed gap-3 rounded-[12px] border border-dashed line p-4 opacity-70" aria-disabled="true">
            <input type="radio" disabled className="mt-1" />
            <span className="grid gap-1">
              <span className="flex items-center gap-2 text-[14px]">
                Connect your inverter with <EnodeMark className="h-4 text-ink" />
                <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] text-muted">coming soon</span>
              </span>
              <span className="block text-[12px] text-muted">One sign-in for most inverter brands, read-only, nothing to share. We are waiting for developer access.</span>
            </span>
          </div>
          {source === "deye" ? (
            <div className="grid gap-3 rounded-[12px] border line p-4">
              <p className="text-[13px] text-ink-2">
                1. In Deye Cloud, share your station (view only) with {shareAccount ? <span className="num rounded-[6px] bg-surface px-1.5 py-0.5 text-ink">{shareAccount}</span> : <span className="text-coral-text">our Deye account, which is being set up</span>}.
                <br />
                2. Enter the station id Deye Cloud shows.
              </p>
              <Link href="/docs#deye" target="_blank" className="inline-flex w-fit items-center gap-1 text-[13px] text-ink-2 underline decoration-ink/20 underline-offset-4 hover:text-ink">
                How to set up Deye <ArrowUpRight size={13} />
              </Link>
              <label className="field">
                Deye station id
                <input inputMode="numeric" value={station} onChange={(e) => setStation(e.target.value.replace(/\D/g, "").slice(0, 12))} required />
              </label>
            </div>
          ) : null}
        </section>

        <section className="panel grid gap-4 p-5 md:p-6">
          <label className="field">
            Invite code
            <input value={invite} onChange={(e) => setInvite(e.target.value.slice(0, 64))} autoComplete="off" required />
          </label>
          <button type="submit" disabled={state.k === "busy" || !w.ready} className="approve-btn w-full sm:w-fit">
            {!w.authenticated ? "Sign in to continue" : state.k === "busy" ? state.msg : "Add my plant"}
          </button>
          {state.k === "error" ? <p className="text-[13px] text-coral-text">{state.msg}</p> : null}
        </section>
      </div>

      <aside className="panel h-fit p-5 md:p-6">
        <h2 className="panel-title mb-4">What happens</h2>
        <ol className="grid gap-3 text-[13px]">
          {["Its seller agent, meter topic and audit trail on Hedera (seconds)", "Its ENS name, which buyers check before they buy (about 2 minutes)", "Every hour: reading, certificate from the issuer, offer on the market", "Buyer agents buy it; the money lands in its account"].map((s, i) => (
            <li key={s} className="flex gap-3">
              <span className="step-dot num shrink-0" data-on={false}>
                {i + 1}
              </span>
              <span className="text-ink-2">{s}</span>
            </li>
          ))}
        </ol>
        <p className="mt-5 flex items-start gap-2 text-[12px] leading-5 text-muted">
          <Check size={13} className="mt-0.5 shrink-0" /> We fund its fees (HBAR, and USD for the issuer). Certificates are demo attestations, labelled with how the meter data was produced.
        </p>
      </aside>
    </form>
  );
}

export function PlantForm(props: { net: "testnet" | "mainnet"; shareAccount: string | null }) {
  return (
    <NeedsPrivy>
      <PlantFormInner {...props} />
    </NeedsPrivy>
  );
}
