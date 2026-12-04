// Issuer agent: POST /issue, x402-gated on Hedera. Physics checks before any mint.
import express from "express";
import { paymentMiddleware } from "@x402/express";
import {
  ROOT,
  audit,
  cfg,
  fromUnits,
  getReading,
  initResourceServer,
  issuerPort,
  ledger,
  link,
  loadState,
  meterTopic,
  mintCertificate,
  mirror,
  party,
  seqUsed,
  toUnits,
  usdPrice,
} from "@cleanhour/hedera";
import { weather } from "@cleanhour/energy";
import path from "node:path";
import { decideItem, parseIssueRequest, type IssueDeps, type ItemResult } from "./issue.ts";

const issuer = party("issuer");
const auditTopic = loadState().topics.audit.issuer!;
const fee = toUnits(cfg.issuanceFeeUSD);
const cacheDir = path.join(ROOT, "state", "weather");

const deps: IssueDeps = {
  // The seller may ask seconds after posting; give the mirror up to 10 s to show the message.
  getReading: (plant, seq) => mirror.waitFor(() => getReading(plant, seq), (r) => r !== null, 10),
  existing: async (plant, hour) => {
    const e = (await ledger())[`${plant}:${hour}`];
    return e && e.serial >= 0 ? { serial: e.serial, delivered: e.status === "delivered", seq: e.seq } : null;
  },
  seqUsed: async (plant, hour, seq) => seqUsed(await ledger(), plant, hour, seq),
  weather: async (plant, hour) => {
    const p = cfg.plants[plant];
    return (await weather(p.lat, p.lon, [hour], { cacheDir })).get(hour)!;
  },
  mint: async (plant, hour, kWh, seq) => {
    const m = await mintCertificate(plant, hour, kWh, seq);
    return { serial: m.serial, duplicate: m.duplicate, tx: m.mintTx };
  },
};

// One request at a time: the ledger file and the issuer's nonce-free tx flow stay simple.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
};

const { server, facilitator } = await initResourceServer();
// Which facilitator settled each payment: logged here, and returned in the /issue body for the seller's audit.
server.onAfterSettle(async (ctx) => {
  console.log(`fee settled via ${facilitator.name}: ${ctx.result.success ? link.tx(String(ctx.result.transaction)) : `failed (${ctx.result.errorReason})`}`);
});

const app = express();
app.use(express.json({ limit: "4kb" }));
app.get("/health", (_req, res) => {
  res.json({ ok: true, network: cfg.network, issuer: issuer.id.toString(), fee: cfg.issuanceFeeUSD, facilitator: facilitator.name, feePayer: facilitator.feePayer });
});
app.use(
  paymentMiddleware(
    {
      "POST /issue": {
        accepts: usdPrice(fee, issuer.id.toString()),
        description: "Cleanhour hourly certificate issuance: up to 6 hours of one plant per call. Demo attestations.",
        mimeType: "application/json",
      },
    },
    server,
  ),
);
app.post("/issue", async (req, res) => {
  const parsed = parseIssueRequest(req.body);
  if (typeof parsed === "string") {
    res.status(400).json({ error: parsed }); // 4xx: the payment is not settled
    return;
  }
  try {
    const results = await serial(async () => {
      const out: ItemResult[] = [];
      for (const item of parsed.items) {
        const r = await decideItem(parsed.plant, item, deps);
        out.push(r);
        if (r.status === "rejected") {
          await audit(auditTopic, issuer, "issuer", "reject", `reject:${parsed.plant}:${item.hour}:${item.meterSeq}`, {
            plant: parsed.plant,
            hour: item.hour,
            meterSeq: item.meterSeq,
            meterTopic: meterTopic(parsed.plant),
            reason: r.reason,
            ...(r.detail ?? {}),
          });
        }
        console.log(`${parsed.plant} ${item.hour} seq ${item.meterSeq}: ${r.status}${"reason" in r ? ` (${r.reason})` : ""}${"serial" in r ? ` serial ${r.serial}` : ""}`);
      }
      return out;
    });
    res.json({ plant: parsed.plant, fee: fromUnits(fee), facilitator: facilitator.name, results });
  } catch (e) {
    console.error("issue failed:", (e as Error).message);
    res.status(503).json({ error: "issuer temporarily unable to process; retry" });
  }
});

app.listen(issuerPort, "127.0.0.1", () => {
  console.log(`issuer ${issuer.id} on http://127.0.0.1:${issuerPort} (${cfg.network}), fee ${cfg.issuanceFeeUSD} USD via ${facilitator.name}, payTo ${link.account(issuer.id.toString())}`);
});
