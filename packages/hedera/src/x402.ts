// x402 on Hedera. Network, asset and facilitator all come from cfg.
import { PrivateKey } from "@hiero-ledger/sdk";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { x402Client } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme as ServerScheme } from "@x402/hedera/exact/server";
import { ExactHederaScheme as ClientScheme } from "@x402/hedera/exact/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { cfg, type FacilitatorSpec } from "./config.ts";
import { usdToken, type Party } from "./client.ts";
import { USD_DECIMALS } from "./money.ts";

export interface ChosenFacilitator {
  name: string;
  feePayer?: string;
  client: HTTPFacilitatorClient;
}

function urlOf(f: FacilitatorSpec): string | null {
  const u = (f.urlEnv ? process.env[f.urlEnv] : f.url)?.trim().replace(/\/+$/, "");
  return u || null;
}

/** Error text with any secret URL replaced by the facilitator's name. */
function clean(msg: string, url: string, name: string) {
  return msg.split(url).join(`<${name}>`);
}

/** Does this /supported body offer `exact` on our network? Returns the fee payer if so. */
export function offersNetwork(supported: unknown, network: string): { ok: boolean; feePayer?: string } {
  const kinds = (supported as { kinds?: { x402Version?: number; scheme?: string; network?: string; extra?: { feePayer?: unknown } }[] })?.kinds;
  if (!Array.isArray(kinds)) return { ok: false };
  const k = kinds.find((x) => x.x402Version === 2 && x.scheme === "exact" && x.network === network);
  return k ? { ok: true, feePayer: typeof k.extra?.feePayer === "string" ? k.extra.feePayer : undefined } : { ok: false };
}

/**
 * Try cfg.facilitators in order: the first whose /supported lists our network wins.
 * FACILITATOR=<name> in the environment restricts the choice to that one (for testing "own").
 * Logs names only, never a URL.
 */
export async function chooseFacilitator(log = console.log): Promise<ChosenFacilitator> {
  const only = process.env.FACILITATOR?.trim();
  const list = cfg.facilitators.filter((f) => !only || f.name === only);
  if (!list.length) throw new Error(`FACILITATOR=${only} is not in this network's facilitator list`);
  for (const f of list) {
    const url = urlOf(f);
    if (!url) {
      log(`facilitator ${f.name}: not configured (${f.urlEnv} missing), skipped`);
      continue;
    }
    const client = new HTTPFacilitatorClient({ url, timeoutMs: 30_000 });
    try {
      const offer = offersNetwork(await client.getSupported(), cfg.x402Network);
      if (offer.ok) {
        log(`facilitator ${f.name}: lists ${cfg.x402Network}, fee payer ${offer.feePayer ?? "?"}, chosen`);
        return { name: f.name, feePayer: offer.feePayer, client };
      }
      log(`facilitator ${f.name}: does not list ${cfg.x402Network}, skipped`);
    } catch (e) {
      log(`facilitator ${f.name}: /supported failed (${clean((e as Error).message, url, f.name)}), skipped`);
    }
  }
  throw new Error(`no facilitator lists ${cfg.x402Network} (tried ${list.map((f) => f.name).join(", ")})`);
}

export function resourceServer(chosen: ChosenFacilitator): x402ResourceServer {
  return new x402ResourceServer(chosen.client).register(
    cfg.x402Network,
    new ServerScheme({ defaultAssets: { [cfg.x402Network]: { asset: usdToken(), decimals: USD_DECIMALS } } }),
  );
}

/** Choose a facilitator and initialise the resource server on it; up to 3 rounds with backoff. */
export async function initResourceServer(log = console.log): Promise<{ server: x402ResourceServer; facilitator: ChosenFacilitator }> {
  for (let i = 1; ; i++) {
    try {
      const facilitator = await chooseFacilitator(log);
      const server = resourceServer(facilitator);
      await server.initialize();
      return { server, facilitator };
    } catch (e) {
      log(`facilitator init round ${i} failed: ${(e as Error).message}`);
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}

/**
 * Route price for the x402 middleware: `units` of the USD token to `payTo`.
 * Flow "upfront": the fee settles BEFORE the handler runs, so nothing is minted unless the fee landed.
 * (The default "authorization" flow settles after the handler: a failed settle left a free certificate.)
 */
export function usdPrice(units: bigint, payTo: string) {
  return {
    scheme: "exact",
    network: cfg.x402Network,
    payTo,
    price: { amount: units.toString(), asset: usdToken() },
    extra: { paymentFlow: "upfront" },
  } as const;
}

/** A fetch that pays in the USD token only, never more than `maxUnits` per payment. */
export function payingFetch(payer: Party, maxUnits: bigint): typeof fetch {
  const signer = createClientHederaSigner(payer.id.toString(), payer.key as PrivateKey, { network: cfg.x402Network });
  const client = x402Client.fromConfig({
    schemes: [{ network: cfg.x402Network, client: new ClientScheme(signer) }],
    spendControls: {
      maxAmountPerPayment: false,
      allowedAssets: [{ network: cfg.x402Network, asset: usdToken(), maxAmountPerPayment: maxUnits.toString() }],
    },
  });
  return wrapFetchWithPayment(fetch, client) as typeof fetch;
}
