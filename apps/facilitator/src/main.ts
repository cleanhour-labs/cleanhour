// Our own x402 facilitator for Hedera: GET /supported, POST /verify, POST /settle.
// Fee payer = the dedicated "facilitator" account (funded by the operator in setup).
// Serves only Cleanhour payments (guard.ts) and listens on localhost: the issuer is its only client.
import express from "express";
import { x402Facilitator } from "@x402/core/facilitator";
import { ExactHederaScheme } from "@x402/hedera/exact/facilitator";
import {
  createHederaClient,
  createHederaPreflightTransfer,
  createHederaSignAndSubmitTransaction,
  createHederaVerifyPayerSignature,
  toFacilitatorHederaSigner,
} from "@x402/hedera";
import { cfg, facilitatorPort, link, loadState, party, toUnits, usdToken } from "@cleanhour/hedera";
import { rateLimiter, refuse, type GuardPolicy } from "./guard.ts";

const payer = party("facilitator");
const st = loadState();
const policy: GuardPolicy = {
  network: cfg.x402Network,
  asset: usdToken(),
  payees: (["issuer", "seller", "treasury"] as const).map((r) => st.accounts[r]).filter((a): a is string => !!a),
  maxUnits: toUnits(cfg.approvalThresholdUSD), // no single x402 payment above the approval threshold
  minUnits: [toUnits(cfg.supplyFeeUSD), toUnits(cfg.issuanceFeeUSD)].reduce((a, b) => (a < b ? a : b)),
};

const signer = toFacilitatorHederaSigner({
  getAddresses: () => [payer.id.toString()],
  // A fresh client per settlement: a shared client's node list drifts after its first transaction
  // ("NodeAccountId not recognized" for the node the payer froze the transaction for). Closed after 60 s.
  signAndSubmitTransaction: createHederaSignAndSubmitTransaction((network) => {
    if (network !== cfg.x402Network) throw new Error(`network ${network} not served`);
    const c = createHederaClient(network);
    setTimeout(() => c.close(), 60_000).unref();
    return c;
  }, payer.key),
  verifyPayerSignature: createHederaVerifyPayerSignature(),
  preflightTransfer: createHederaPreflightTransfer(),
});

const facilitator = new x402Facilitator().register(cfg.x402Network, new ExactHederaScheme(signer));
const guard = async (ctx: { requirements: unknown }) => {
  const why = refuse(ctx.requirements as Record<string, string>, policy);
  return why ? { abort: true as const, reason: "policy_refused", message: why } : undefined;
};
facilitator.onBeforeVerify(guard).onBeforeSettle(guard);
facilitator.onSettleFailure(async (ctx) => {
  console.error(`settle error: ${ctx.error.message}`);
});

const allow = rateLimiter(60);
const app = express();
app.use(express.json({ limit: "16kb" }));

app.get("/supported", (_req, res) => {
  res.json(facilitator.getSupported());
});

for (const op of ["verify", "settle"] as const) {
  app.post(`/${op}`, async (req, res) => {
    if (!allow()) {
      res.status(429).json({ error: "rate limited" });
      return;
    }
    const { paymentPayload, paymentRequirements } = req.body ?? {};
    if (!paymentPayload || !paymentRequirements) {
      res.status(400).json({ error: "paymentPayload and paymentRequirements required" });
      return;
    }
    try {
      const r = await facilitator[op](paymentPayload, paymentRequirements);
      const amount = `${paymentRequirements.amount} units to ${paymentRequirements.payTo}`;
      if (op === "settle") {
        const tx = (r as { transaction?: string }).transaction;
        console.log(`settle ${amount}: ${(r as { success: boolean }).success ? link.tx(String(tx)) : `FAILED ${(r as { errorReason?: string }).errorReason}: ${(r as { errorMessage?: string }).errorMessage ?? ""}`}`);
      } else if (!(r as { isValid: boolean }).isValid) {
        console.log(`verify ${amount}: invalid (${(r as { invalidReason?: string }).invalidReason}: ${(r as { invalidMessage?: string }).invalidMessage ?? ""})`);
      }
      res.json(r);
    } catch (e) {
      console.error(`${op} error: ${(e as Error).message}`);
      res.status(500).json({ error: `${op} failed` });
    }
  });
}

app.listen(facilitatorPort, "127.0.0.1", () => {
  console.log(`own facilitator on http://127.0.0.1:${facilitatorPort} (${cfg.x402Network}), fee payer ${link.account(payer.id.toString())}`);
  console.log(`serves payments to ${policy.payees.join(", ")} in ${policy.asset}, max ${policy.maxUnits} units each`);
});
