import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Bot, Building2 } from "lucide-react";
import { getNet } from "@/lib/data";
import { fetchAgents } from "@/lib/agents";
import { PageTitle, Panel } from "@/components/ui";
import { MyAgents } from "@/components/my-agents";

export const metadata: Metadata = { title: "Buyer agents" };

export default async function BuyersPage() {
  const net = await getNet();
  const open = true; // testnet: funded by the market; mainnet: funded from the owner's own wallet
  const agents = await fetchAgents(net);
  return (
    <>
      <PageTitle live={new Date().toISOString()} title="Buyer agents" sub="Each agent buys clean electricity hour by hour for someone, inside their budget, and asks them before a large buy." />
      <Panel title="Your agent" className="enter">
        <MyAgents signupOpen={open} />
      </Panel>
      <Panel title="On the market" className="mt-4">
        <ul className="grid gap-2">
          <li>
            <Link href="/buyer/dc-lagos" className="flex items-center justify-between rounded-[12px] border line px-4 py-3 transition-colors hover:bg-paper">
              <span className="flex items-center gap-2.5 text-[15px]">
                <Building2 size={16} strokeWidth={1.6} /> dc-lagos
                <span className="text-[12px] text-muted">our Lagos data centre, the first agent</span>
              </span>
              <ArrowRight size={15} />
            </Link>
          </li>
          {(agents ?? []).map((a) => (
            <li key={a.name}>
              <Link href={`/buyer/${a.name}`} className="flex items-center justify-between rounded-[12px] border line px-4 py-3 transition-colors hover:bg-paper">
                <span className="flex items-center gap-2.5 text-[15px]">
                  <Bot size={16} strokeWidth={1.6} /> {a.name}
                  <span className="text-[12px] text-muted">
                    ₦{a.rules.budgetNGN.toLocaleString("en-US")} a day, {a.rules.load.baseKwh} kWh an hour
                  </span>
                </span>
                <ArrowRight size={15} />
              </Link>
            </li>
          ))}
        </ul>
        {agents === null ? <p className="mt-3 text-[13px] text-coral-text">The agent service did not answer; signed-up agents are not listed right now.</p> : null}
      </Panel>
    </>
  );
}
