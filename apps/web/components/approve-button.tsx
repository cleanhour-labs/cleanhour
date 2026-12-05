"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, PenLine } from "lucide-react";
import type { Net } from "@/lib/network";

// WalletConnect project id: a public identifier (it ships in the page), not a secret.
const PROJECT_ID = process.env.NEXT_PUBLIC_WC_PROJECT_ID || "235587ff0d0dfd1890cb93361cd2545b";

type Connector = import("@hashgraph/hedera-wallet-connect").DAppConnector;
const connectors = new Map<Net, Promise<Connector>>();

/** One WalletConnect connector per network for the page's life. */
export function connectorFor(net: Net): Promise<Connector> {
  if (!connectors.has(net)) {
    connectors.set(
      net,
      (async () => {
        const { DAppConnector, HederaJsonRpcMethod, HederaSessionEvent, HederaChainId } = await import("@hashgraph/hedera-wallet-connect");
        const { LedgerId } = await import("@hiero-ledger/sdk");
        const dc = new DAppConnector(
          { name: "Cleanhour", description: "Approve a large clean-energy purchase", url: window.location.origin, icons: [`${window.location.origin}/icon.svg`] },
          net === "mainnet" ? LedgerId.MAINNET : LedgerId.TESTNET,
          PROJECT_ID,
          Object.values(HederaJsonRpcMethod),
          [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
          [net === "mainnet" ? HederaChainId.Mainnet : HederaChainId.Testnet],
        );
        await dc.init({ logger: "error" });
        await new Promise((r) => setTimeout(r, 600)); // browser extensions announce themselves just after init
        return dc;
      })(),
    );
  }
  return connectors.get(net)!;
}

/**
 * One click: HashPack signs the waiting schedule. Only the vault's second key can complete it, so the button asks
 * for that wallet; any other account is refused before anything is signed. The server checked the schedule's
 * contents against the buyer's audit entry before showing this button.
 */
export function ApproveButton({ scheduleId, wallet, net, explorer, precheck }: { scheduleId: string; wallet: string; net: Net; explorer: string; precheck?: () => Promise<"ok" | "executed"> }) {
  const router = useRouter();
  const [state, setState] = useState<{ k: "idle" | "busy" | "done" | "error"; msg?: string; tx?: string }>({ k: "idle" });
  const run = async () => {
    setState({ k: "busy", msg: precheck ? "Checking the purchase" : "Connecting your wallet" });
    try {
      // The agent service re-checks the schedule on the ledger against what the agent recorded.
      if (precheck && (await precheck()) === "executed") return setState({ k: "done", tx: undefined });
      setState({ k: "busy", msg: "Connecting your wallet" });
      const dc = await connectorFor(net);
      const mine = () => dc.signers.find((s) => s.getAccountId().toString() === wallet);
      if (!mine()) {
        const ext = dc.extensions.find((e) => e.available && /hashpack/i.test(e.name ?? ""));
        if (ext) await dc.connectExtension(ext.id);
        else await dc.openModal();
      }
      const signer = mine();
      if (!signer) {
        const got = dc.signers.map((s) => s.getAccountId().toString()).join(", ") || "none";
        throw new Error(`this buy needs ${wallet}; the wallet connected ${got}`);
      }
      setState({ k: "busy", msg: "Confirm in HashPack" });
      const { ScheduleSignTransaction } = await import("@hiero-ledger/sdk");
      const tx = await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWithSigner(signer);
      const res = await tx.executeWithSigner(signer);
      setState({ k: "done", tx: res.transactionId.toString() });
      setTimeout(() => router.refresh(), 4000);
    } catch (e) {
      const m = (e as Error)?.message ?? String(e);
      setState({ k: "error", msg: /reject|denied|cancel/i.test(m) ? "Cancelled in the wallet" : m.slice(0, 160) });
    }
  };
  if (state.k === "done" && !state.tx) return <span className="approve-done">Already approved</span>;
  if (state.k === "done")
    return (
      <a href={`${explorer}/transaction/${state.tx}`} target="_blank" rel="noreferrer" className="approve-done">
        Approved, payment sent <ArrowUpRight size={14} strokeWidth={1.8} aria-hidden="true" />
      </a>
    );
  return (
    <div className="grid gap-1.5">
      <button type="button" onClick={run} disabled={state.k === "busy"} className="approve-btn">
        <PenLine size={16} strokeWidth={1.8} aria-hidden="true" />
        {state.k === "busy" ? state.msg : "Approve with HashPack"}
      </button>
      <p className={`text-[12px] ${state.k === "error" ? "text-coral-text" : "text-muted"}`}>
        {state.k === "error" ? state.msg : <>Signs as <span className="num">{wallet}</span>. Only that wallet can approve.</>}
      </p>
    </div>
  );
}

/** The connected HashPack signer for `account`, connecting the extension (or the QR modal) if needed. */
export async function hashpackSigner(net: Net, account: string) {
  const dc = await connectorFor(net);
  const mine = () => dc.signers.find((s) => s.getAccountId().toString() === account);
  if (!mine()) {
    const ext = dc.extensions.find((e) => e.available && /hashpack/i.test(e.name ?? ""));
    if (ext) await dc.connectExtension(ext.id);
    else await dc.openModal();
  }
  const signer = mine();
  if (!signer) throw new Error(`this needs your account ${account}; the wallet connected ${dc.signers.map((s) => s.getAccountId().toString()).join(", ") || "none"}`);
  return signer;
}
