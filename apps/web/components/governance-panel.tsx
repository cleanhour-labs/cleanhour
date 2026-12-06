// Who may change the agents' ENS records (the main names, *.cleanhour.eth on Sepolia): two Bloxchain Accounts with
// different policies. Each Account's Etherscan page lists every governed write it sent, with Success or Fail, so a fresh
// `pnpm gov:demo` run shows up there by itself. Addresses and proof txs are public (README, "Governed ENS admin").
import { ArrowUpRight, ShieldCheck, ShieldX, TimerReset, Zap } from "lucide-react";
import { Panel } from "@/components/ui";

const SCAN = "https://sepolia.etherscan.io";
const ROUTINE = "0x93cFCBfd6bb895D0Bc2E98ddF5327B77C96C8a47";
const SENSITIVE = "0xd5246F6910e61a98eC13aeE69a04bC7472E7530c";
const PROOF = {
  allowed: "0xd43cf8cea050886e85880f33f17136faffdf2129d94af440bcd29da981336a4a",
  rejected: "0xf75be836338e8ab3c71d87a05647e25a68df0a0c063e624a2d666b4eafbc0d93",
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-[13px] text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
      {children}
      <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
    </a>
  );
}

export function GovernancePanel() {
  return (
    <Panel className="mt-4" title="Who can change the agents' identities" action={<span className="text-[12px] text-muted">Bloxchain on Sepolia</span>}>
      <p className="max-w-[720px] text-[14px] leading-[21px] text-ink-2">
        Each agent&apos;s ENS name holds its Hedera account, topics and payment details. They are written only through two Bloxchain Accounts, each limited on-chain to what it may touch. The name owner keeps a break-glass key for emergencies.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-[12px] border line p-4">
          <p className="flex items-center gap-2 text-[15px] font-medium">
            <Zap size={16} strokeWidth={1.6} className="text-green" aria-hidden="true" /> Routine Account
          </p>
          <p className="mt-1 text-[13px] leading-[19px] text-ink-2">Endpoints, place, topics. Executes at once. Payment records are outside its policy: the chain refuses them.</p>
          <p className="mt-2.5">
            <Out href={`${SCAN}/address/${ROUTINE}`}>{short(ROUTINE)} · every transaction</Out>
          </p>
        </div>
        <div className="rounded-[12px] border line p-4">
          <p className="flex items-center gap-2 text-[15px] font-medium">
            <TimerReset size={16} strokeWidth={1.6} className="text-coral-text" aria-hidden="true" /> Sensitive Account
          </p>
          <p className="mt-1 text-[13px] leading-[19px] text-ink-2">Hedera account, payment details. Held for 1 day, or released at once by a second wallet&apos;s signature.</p>
          <p className="mt-2.5">
            <Out href={`${SCAN}/address/${SENSITIVE}`}>{short(SENSITIVE)} · every transaction</Out>
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t line pt-4 text-[13px]">
        <span className="text-muted">Proof on-chain</span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck size={15} strokeWidth={1.6} className="text-green" aria-hidden="true" />
          <Out href={`${SCAN}/tx/${PROOF.allowed}`}>Allowed: routine record written</Out>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldX size={15} strokeWidth={1.6} className="text-coral-text" aria-hidden="true" />
          <Out href={`${SCAN}/tx/${PROOF.rejected}`}>Rejected: payment record refused</Out>
        </span>
      </div>
    </Panel>
  );
}
