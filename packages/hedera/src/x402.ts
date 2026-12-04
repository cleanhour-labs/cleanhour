// x402 on Hedera. Network, asset and facilitator all come from cfg.
import { PrivateKey } from "@hiero-ledger/sdk";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { x402Client } from "@x402/core/client";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme as ServerScheme } from "@x402/hedera/exact/server";
import { ExactHederaScheme as ClientScheme } from "@x402/hedera/exact/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { cfg } from "./config.ts";
import { usdToken, type Party } from "./client.ts";
import { USD_DECIMALS } from "./money.ts";

function facilitatorHeaders(): Record<string, string> {
  const name = cfg.facilitatorApiKeyEnv;
  if (!name) return {};
  const key = process.env[name]?.trim();
  if (!key) throw new Error(`${name} missing from .env (the facilitator requires an API key on this network)`);
  return { "X-Api-Key": key };
}

export function resourceServer(): x402ResourceServer {
  const headers = facilitatorHeaders();
  const facilitator = new HTTPFacilitatorClient({
    url: cfg.facilitator,
    createAuthHeaders: async () => ({ verify: headers, settle: headers, supported: headers }),
  });
  return new x402ResourceServer(facilitator).register(
    cfg.x402Network,
    new ServerScheme({ defaultAssets: { [cfg.x402Network]: { asset: usdToken(), decimals: USD_DECIMALS } } }),
  );
}

/** Fetch with timeout to startup: retry the facilitator's /supported up to 3 times. */
export async function initResourceServer(server: x402ResourceServer, log = console.log) {
  for (let i = 1; ; i++) {
    try {
      await server.initialize();
      return;
    } catch (e) {
      log(`facilitator init attempt ${i} failed: ${(e as Error).message}`);
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}

/** Route price for the x402 middleware: `units` of the USD token to `payTo`. */
export function usdPrice(units: bigint, payTo: string) {
  return { scheme: "exact", network: cfg.x402Network, payTo, price: { amount: units.toString(), asset: usdToken() } } as const;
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
