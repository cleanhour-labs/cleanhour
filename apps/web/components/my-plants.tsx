"use client";
// The signed-in person's plants, the way to add one, and (once, right after sign-up) a push meter's token.
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy, Plus, Sun, Wind } from "lucide-react";
import { NeedsPrivy } from "@/components/privy-root";
import { usePrivyWallet } from "@/lib/privy-wallet";

interface Mine {
  name: string;
  spec: { tech: "solar" | "wind"; capacityKw: number; place: string };
  meter: { source: string };
  fleet?: boolean; // one of our own plants, shown under its owner's wallet (read-only; we run it)
}

function MyPlantsInner({ signupOpen }: { signupOpen: boolean }) {
  const w = usePrivyWallet();
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { authenticated, ready, call } = w;
  useEffect(() => {
    if (!ready || !authenticated) return;
    call<{ plants?: Mine[] }>("me")
      .then((r) => setMine(r.plants ?? []))
      .catch((e) => setError((e as Error).message));
  }, [ready, authenticated, call]);

  if (!ready) return <p className="text-[14px] text-muted">Loading</p>;
  if (!authenticated)
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-[14px] text-ink-2">Have solar panels or a turbine in Lagos? Sign in to add your plant and let its agent sell certificates for its clean hours.</p>
        <button type="button" onClick={() => w.login()} className="approve-btn">
          Sign in
        </button>
      </div>
    );
  return (
    <div className="grid gap-3">
      {error ? <p className="text-[13px] text-coral-text">{error}</p> : null}
      {mine?.map((p) => (
        <Link key={p.name} href={p.fleet ? `/plants/${p.name}` : `/seller/${p.name}`} className="flex items-center justify-between rounded-[12px] border line px-4 py-3 transition-colors hover:bg-paper">
          <span className="flex items-center gap-2.5 text-[15px]">
            {p.spec.tech === "solar" ? <Sun size={16} strokeWidth={1.6} /> : <Wind size={16} strokeWidth={1.6} />}
            {p.name}
            <span className="text-[12px] text-muted">
              {p.spec.capacityKw} kW, {p.spec.place}
              {p.fleet ? " · operated by Cleanhour" : ""}
            </span>
          </span>
          <ArrowRight size={15} />
        </Link>
      ))}
      {mine && mine.length === 0 ? <p className="text-[14px] text-ink-2">You have no plant yet.</p> : null}
      {signupOpen ? (
        <Link href="/seller/new" className="approve-btn w-fit">
          <Plus size={16} strokeWidth={1.8} /> {mine?.length ? "Add another plant" : "Add my plant"}
        </Link>
      ) : (
        <p className="text-[13px] text-muted">On mainnet, plants with a vendor-read meter (Deye) can join; ask us for an invite.</p>
      )}
    </div>
  );
}

export function MyPlants(props: { signupOpen: boolean }) {
  return (
    <NeedsPrivy>
      <MyPlantsInner {...props} />
    </NeedsPrivy>
  );
}

/** Shown once after a push-meter sign-up: the token and how to send a reading. */
export function PushToken({ plant, api }: { plant: string; api: string }) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => setToken(sessionStorage.getItem(`push:${plant}`)), [plant]);
  if (!token) return null;
  const example = `curl -X POST ${api}/api/meter/${plant} \\\n  -H "authorization: Bearer ${token}" -H "content-type: application/json" \\\n  -d '{"hour":"2026-12-05T10Z","kWh":2.4}'`;
  return (
    <div className="grid gap-3 rounded-[12px] border border-coral-text/40 p-4">
      <p className="text-[14px]">Your meter&apos;s token. Save it now: it is shown only once.</p>
      <pre className="num overflow-x-auto rounded-[8px] bg-paper p-3 text-[12px] whitespace-pre">{example}</pre>
      <p className="text-[12px] text-muted">Send one reading per UTC hour after it ends (energy in kWh for that hour). Readings are self-reported: the issuer still refuses anything the weather and size make impossible.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => navigator.clipboard.writeText(example)} className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border line px-3 text-[13px]">
          <Copy size={13} /> Copy
        </button>
        <button
          type="button"
          onClick={() => {
            sessionStorage.removeItem(`push:${plant}`);
            setToken(null);
          }}
          className="inline-flex h-9 items-center rounded-[8px] bg-ink px-3 text-[13px] text-paper"
        >
          I saved it
        </button>
      </div>
    </div>
  );
}
