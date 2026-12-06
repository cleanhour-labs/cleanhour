"use client";
// Add a plant: name, solar or wind, size and area (Lagos zone, rounded), then how its meter reports. We create its
// seller agent, meter topic and ENS name; it reads, gets certified and sells every hour from then on.
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, Check, Cpu, Plug, Radio, Sparkles, Sun, Wind, Loader2 } from "lucide-react";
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
const SOURCES: Record<Source, { title: string; short: string; trust: string }> = {
  deye: { title: "My Deye inverter", short: "We read it from Deye's cloud.", trust: "vendor-verified" },
  push: { title: "My meter sends it", short: "Your meter or script sends one number an hour.", trust: "self-reported" },
  sim: { title: "Simulate it for now", short: "Follows the real weather. Test network only.", trust: "simulated" },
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
  const [state, setState] = useState<{ k: "idle" | "busy" | "error"; msg?: string; step?: 1 | 2 }>({ k: "idle" });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!w.authenticated) return w.login();
    try {
      const [place, lat, lon] = AREAS[area];
      const body = { invite, plant: { name, tech, capacityKw: Number(cap), lat, lon, place, source, ...(source === "deye" ? { stationId: station } : {}) } };
      // Two steps the person can see: the check (nothing is created), then the plant's agent on Hedera.
      setState({ k: "busy", msg: source === "deye" ? "Checking your station on Deye Cloud" : "Checking your details", step: 1 });
      await w.call("join/seller/check", body);
      setState({ k: "busy", msg: "Creating its seller agent and meter on Hedera", step: 2 });
      const r = await w.call<{ name: string; pushToken?: string }>("join/seller", body);
      // The push token is shown once, on the plant page, then forgotten by this browser.
      if (r.pushToken) sessionStorage.setItem(`push:${r.name}`, r.pushToken);
      router.push(`/seller/${r.name}?new=1`);
    } catch (err) {
      setState({ k: "error", msg: ((err as Error).message ?? String(err)).slice(0, 200) });
    }
  };

  const card = (on: boolean) => `relative grid gap-1.5 rounded-[14px] border p-4 text-left transition-[background-color,border-color,box-shadow] ${on ? "border-green/60 bg-surface shadow-[0_0_0_3px_color-mix(in_srgb,var(--green)_14%,transparent)]" : "line bg-sunk/60 hover:border-ink/20"}`;
  const dot = { deye: "bg-green", push: "bg-coral", sim: "bg-ink/30" } as const;
  const ICON = { deye: Cpu, push: Radio, sim: Sparkles } as const;

  return (
    <form onSubmit={submit} className="grid max-w-[820px] gap-5">
      <section className="panel grid gap-5 p-5 md:p-7">
        <div>
          <h2 className="text-[18px] font-medium">Your plant</h2>
          <p className="mt-0.5 text-[13px] text-muted">Only its area is shown publicly.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(["solar", "wind"] as const).map((t) => {
            const I = t === "solar" ? Sun : Wind;
            return (
              <button key={t} type="button" onClick={() => setTech(t)} className={card(tech === t)} aria-pressed={tech === t}>
                <I size={22} strokeWidth={1.5} className={tech === t ? "text-green" : "text-ink-2"} />
                <span className="text-[15px] font-medium capitalize">{t}</span>
                <span className="text-[12px] text-muted">{t === "solar" ? "Panels on a roof or a field" : "A turbine"}</span>
              </button>
            );
          })}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="field">
            How big? (kW)
            <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, "").slice(0, 6))} required />
          </label>
          <label className="field">
            Where in Lagos?
            <select value={area} onChange={(e) => setArea(Number(e.target.value))} className="h-[42px] rounded-[10px] border line bg-paper px-3 text-[15px] text-ink">
              {AREAS.map(([n], i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          Give it a name
          <input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24))} placeholder="ade-roof" autoComplete="off" required />
          <small>Lowercase letters, numbers and dashes. It becomes {name || "ade-roof"}.{net === "testnet" ? "test." : ""}cleanhour.eth</small>
        </label>
      </section>

      <section className="panel grid gap-4 p-5 md:p-7">
        <div>
          <h2 className="text-[18px] font-medium">How do we read it?</h2>
          <p className="mt-0.5 text-[13px] text-muted">Buyers see where the numbers come from, and some only buy verified ones.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["deye", "push", "sim"] as const)
            .filter((k) => allowed.includes(k))
            .map((k) => {
              const I = ICON[k];
              return (
                <button key={k} type="button" onClick={() => setSource(k)} className={card(source === k)} aria-pressed={source === k}>
                  <I size={20} strokeWidth={1.5} className={source === k ? "text-green" : "text-ink-2"} />
                  <span className="text-[14px] font-medium">{SOURCES[k].title}</span>
                  <span className="flex items-center gap-1.5 text-[11px] text-muted">
                    <span className={`size-1.5 rounded-full ${dot[k]}`} aria-hidden="true" /> {SOURCES[k].trust}
                  </span>
                  <span className="text-[12px] leading-5 text-ink-2">{SOURCES[k].short}</span>
                </button>
              );
            })}
          <div className={`${card(false)} cursor-not-allowed opacity-60`} aria-disabled="true">
            <Plug size={20} strokeWidth={1.5} className="text-ink-2" />
            <span className="flex items-center gap-2 text-[14px] font-medium">
              <EnodeMark className="h-4 text-ink" />
              <span className="rounded-full bg-paper px-2 py-0.5 text-[10px] font-normal text-muted">soon</span>
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="size-1.5 rounded-full bg-green" aria-hidden="true" /> vendor-verified
            </span>
            <span className="text-[12px] leading-5 text-ink-2">Sign in to your inverter brand once. Nothing to share.</span>
          </div>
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

      <section className="panel grid gap-4 p-5 md:p-7">
        <label className="field">
          Invite code
          <input value={invite} onChange={(e) => setInvite(e.target.value.slice(0, 64))} autoComplete="off" required />
        </label>
        <button type="submit" disabled={state.k === "busy" || !w.ready} className="approve-btn w-full sm:w-fit">
          {!w.authenticated ? "Sign in to continue" : state.k === "busy" ? "Working on it" : "Add my plant"}
        </button>
        {state.k === "busy" ? (
          <p role="status" aria-live="polite" className="flex items-center gap-2 text-[13px] text-ink-2">
            <Loader2 size={15} strokeWidth={1.8} className="motion-safe:animate-spin" aria-hidden="true" />
            <span className="num text-muted">Step {state.step ?? 1} of 2</span> {state.msg}
            {state.step === 1 && source === "deye" ? <span className="text-muted">(can take a few seconds)</span> : null}
            {state.step === 2 ? <span className="text-muted">(up to 30 seconds)</span> : null}
          </p>
        ) : null}
        {state.k === "error" ? <p className="text-[13px] text-coral-text">{state.msg}</p> : null}
        <ol className="grid gap-2 border-t line pt-4 text-[12px] text-muted sm:grid-cols-3">
          {["Its own seller agent is created in seconds", "Every hour: a reading, a certificate, an offer", "Buyers buy it; you earn into its account"].map((t, i) => (
            <li key={t} className="flex items-start gap-2">
              <span className="step-dot num shrink-0" data-on={false}>
                {i + 1}
              </span>
              <span className="pt-0.5">{t}</span>
            </li>
          ))}
        </ol>
        <p className="flex items-start gap-2 text-[11px] text-muted">
          <Check size={12} className="mt-0.5 shrink-0" /> We pay its network fees. Certificates are demo attestations.
        </p>
      </section>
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
