// Hedera Agent Kit (@hashgraph/hedera-agent-kit) for the buyer side's own actions: budget allowance, fee float,
// vault funding and the retirement return. Each runs as an Agent Kit tool in AUTONOMOUS mode with the kit's
// HcsAuditTrailHook, which writes its own audit entry (tool, params, transaction id, status) to the buyer's HCS
// audit topic, next to our structured JSON events. Multi-party steps (the atomic sale, scheduled buys, the human
// signature) stay on the SDK: the kit has no tool for transactions signed by several parties.
import { AgentMode } from "@hashgraph/hedera-agent-kit";
import { allCorePlugins } from "@hashgraph/hedera-agent-kit/plugins";
import { HcsAuditTrailHook } from "@hashgraph/hedera-agent-kit/hooks";
import type { Party } from "./client.ts";

/** The Agent Kit tools we use; the audit hook logs exactly these. */
export const KIT_TOOLS = ["approve_token_allowance_tool", "transfer_fungible_token_tool", "transfer_non_fungible_token_tool", "approve_nft_allowance_tool"] as const;
export type KitTool = (typeof KIT_TOOLS)[number];

export class KitError extends Error {}

/**
 * Run one Agent Kit tool as `by` (its client signs and pays), audited to `auditTopic` by the kit's hook.
 * Returns the transaction id. Throws KitError unless the kit reports SUCCESS.
 */
export async function kit(by: Party, method: KitTool, params: Record<string, unknown>, auditTopic: string): Promise<string> {
  const context = {
    mode: AgentMode.AUTONOMOUS,
    accountId: by.id.toString(),
    hooks: [new HcsAuditTrailHook([...KIT_TOOLS], auditTopic, by.client)],
  };
  const tool = allCorePlugins.flatMap((p) => p.tools(context as never)).find((t) => t.method === method);
  if (!tool) throw new KitError(`Agent Kit has no tool ${method}`);
  const out = (await tool.execute(by.client, context as never, params)) as { raw?: { status?: string; transactionId?: string; error?: string; errorCode?: string } };
  const raw = out?.raw;
  if (raw?.status !== "SUCCESS") throw new KitError(`Agent Kit ${method} failed: ${raw?.errorCode ?? raw?.error ?? "unknown"}`);
  return String(raw.transactionId ?? "");
}

/** Token amount for the kit (display units). Exact for our 6-decimal USD token up to ~9e9 (checked against the mirror, to the unit). */
export const kitAmount = (units: bigint, decimals = 6) => Number(units) / 10 ** decimals;
