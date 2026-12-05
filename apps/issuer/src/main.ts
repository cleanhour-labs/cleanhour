// Issuer agent: POST /issue, x402-gated on Hedera. Physics checks before any mint.
import express from "express";
import { AccountId } from "@hiero-ledger/sdk";
import { paymentMiddleware } from "@x402/express";
import {
  LAGOS_ZONE,
  ROOT,
  isStorage,
  zoneOf,
  audit,
  collection,
  hbarCost,
  market,
  readAudit,
  cfg,
  fromUnits,
  getReading,
  initResourceServer,
  issuerPort,
  hourEntries,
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
  selfFundDecision,
  swapUsdcForHbar,
  plantSpec,
  plantRecord,
  plantSeller,
  sellerAccounts,
  listAgents,
} from "@cleanhour/hedera";
import { weather } from "@cleanhour/energy";
import { hourObservation, wxmDay } from "@cleanhour/paid";
import { MarketReader, parseSupplyQuery, supplyView, type Offer } from "@cleanhour/market";
import path from "node:path";
import { decideItem, parseIssueRequest, type IssueDeps, type ItemResult } from "./issue.ts";
import { charge, discharge, parseChargeRequest, parseDischargeRequest, StorageRefused, storageState } from "./storage.ts";

const issuer = party("issuer");
const auditTopic = loadState().topics.audit.issuer!;
const fee = toUnits(cfg.issuanceFeeUSD);
const supplyFee = toUnits(cfg.supplyFeeUSD);
const st = loadState();
// Signed-up buyers and plants join over time: the supply feed re-reads who may post (see /supply).
const marketParties = () => ({ seller: sellerAccounts(), buyer: [st.accounts.buyer!, ...listAgents().map((a) => a.accounts.buyer!).filter(Boolean)], battery: st.accounts.battery });
const marketReader = new MarketReader(marketParties());
const cacheDir = path.join(ROOT, "state", "weather");

/** Delivery target for a signed-up plant: only its account id is used (the issuer pays and signs). */
const deliverTo = (id: string) => ({ role: "seller", id: AccountId.fromString(id), key: issuer.key, client: issuer.client });

const deps: IssueDeps = {
  // The seller may ask seconds after posting; give the mirror up to 10 s to show the message.
  getReading: (plant, seq) => mirror.waitFor(() => getReading(plant, seq), (r) => r !== null, 10),
  existing: async (plant, hour) => {
    const entries = [...hourEntries(await ledger(), plant, hour).entries()].sort(([a], [b]) => a - b).map(([, e]) => e);
    if (!entries.length) return null;
    const done = entries.filter((e) => e.serial >= 0);
    // delivered only if every chunk of the reading exists and is delivered (mint() finishes a partial set)
    return { serials: done.map((e) => e.serial), delivered: false, seq: entries[0].seq };
  },
  seqUsed: async (plant, hour, seq) => seqUsed(await ledger(), plant, hour, seq),
  weather: async (plant, hour) => {
    const p = plantSpec(plant)!;
    return (await weather(p.lat, p.lon, [hour], { cacheDir })).get(hour)!;
  },
  observed: async (plant, hour) => {
    const p = plantSpec(plant)!;
    const day = await wxmDay(p.lat, p.lon, hour.slice(0, 10), cacheDir, console.log);
    if ("unavailable" in day) return day;
    // A fresh purchase goes on the issuer's audit trail with its Base payment.
    if (day.tx && Date.now() - Date.parse(day.fetchedAt) < 60_000)
      await audit(auditTopic, issuer, "issuer", "weather.bought", `wxm:${day.lat}:${day.lon}:${day.date}:${day.fetchedAt}`, { source: "WeatherXM", via: "x402 on Base", lat: day.lat, lon: day.lon, date: day.date, hours: day.hours.length, costUSD: fromUnits(BigInt(day.units ?? "0")), baseTx: day.tx });
    const obs = hourObservation(day, null, hour);
    return obs ? { obs } : { unavailable: `WeatherXM has no observation for ${hour}` };
  },
  mint: async (plant, hour, kWh, seq) => {
    // A signed-up plant's certificates go to its own seller agent; fleet plants to the fleet seller.
    const own = plantRecord(plant)?.accounts.seller;
    const m = await mintCertificate(plant, hour, kWh, seq, new Date(), own ? deliverTo(own) : undefined);
    return { serials: m.serials, duplicate: m.duplicate, tx: m.mintTxs[0] };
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
// /supply query is validated BEFORE the payment step, so a bad query never costs the buyer a fee.
app.get("/supply", (req, res, next) => {
  const q = parseSupplyQuery(req.query as Record<string, unknown>, LAGOS_ZONE, market.supplyMaxHours, new Date());
  if (typeof q === "string") {
    res.status(400).json({ error: q });
    return;
  }
  next();
});
// /issue body too: with the settle-first flow a 400 after payment would still cost the seller the fee.
app.post("/issue", (req, res, next) => {
  const parsed = parseIssueRequest(req.body);
  if (typeof parsed === "string") {
    res.status(400).json({ error: parsed });
    return;
  }
  next();
});
// Storage bodies are validated before payment too.
for (const [route, parse] of [["/storage/charge", parseChargeRequest], ["/storage/discharge", parseDischargeRequest]] as const) {
  app.post(route, (req, res, next) => {
    const p = parse(req.body);
    if (typeof p === "string") {
      res.status(400).json({ error: p });
      return;
    }
    next();
  });
}
app.get("/storage/state", (req, res) => {
  const plant = String(req.query.plant ?? "");
  if (!cfg.storage[plant]) return void res.status(400).json({ error: "unknown storage plant" });
  res.json(storageState(plant));
});
app.use(
  paymentMiddleware(
    {
      "GET /supply": {
        accepts: usdPrice(supplyFee, issuer.id.toString()),
        description: "Cleanhour supply feed: checked, unsold certificates by hour in a grid zone, with offer IDs. Demo attestations.",
        mimeType: "application/json",
      },
      "POST /storage/charge": {
        accepts: usdPrice(fee, issuer.id.toString()),
        description: "Cleanhour storage: retire certificates into a battery's state of charge (the issuer's ledger).",
        mimeType: "application/json",
      },
      "POST /storage/discharge": {
        accepts: usdPrice(fee, issuer.id.toString()),
        description: "Cleanhour storage: mint discharge certificates within the battery's state of charge.",
        mimeType: "application/json",
      },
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
    res.status(400).json({ error: parsed }); // unreachable: checked before payment above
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
        console.log(`${parsed.plant} ${item.hour} seq ${item.meterSeq}: ${r.status}${"reason" in r ? ` (${r.reason})` : ""}${"serials" in r ? ` serials ${r.serials.length > 3 ? `${r.serials[0]}..${r.serials.at(-1)} (${r.serials.length})` : r.serials.join(",")}` : ""}`);
      }
      return out;
    });
    res.json({ plant: parsed.plant, fee: fromUnits(fee), facilitator: facilitator.name, results });
  } catch (e) {
    console.error("issue failed:", (e as Error).message);
    res.status(503).json({ error: "issuer temporarily unable to process; retry" });
  }
});

app.post("/storage/charge", async (req, res) => {
  const p = parseChargeRequest(req.body) as { plant: string; serials: number[] };
  try {
    res.json(await serial(() => charge(p.plant, p.serials)));
  } catch (e) {
    if (e instanceof StorageRefused) return void res.json({ refused: true, reason: e.message }); // fee kept, like a rejected reading
    console.error("storage charge failed:", (e as Error).message);
    res.status(503).json({ error: "storage temporarily unavailable; retry" });
  }
});
app.post("/storage/discharge", async (req, res) => {
  const p = parseDischargeRequest(req.body) as { plant: string; hour: string; kWh: string };
  try {
    res.json(await serial(() => discharge(p.plant, p.hour, p.kWh)));
  } catch (e) {
    if (e instanceof StorageRefused) return void res.json({ refused: true, reason: e.message });
    console.error("storage discharge failed:", (e as Error).message);
    res.status(503).json({ error: "storage temporarily unavailable; retry" });
  }
});

app.get("/supply", async (req, res) => {
  const q = parseSupplyQuery(req.query as Record<string, unknown>, LAGOS_ZONE, market.supplyMaxHours, new Date()) as { from: string; to: string };
  try {
    marketReader.setParties(marketParties());
    await marketReader.poll();
    const offers = marketReader.all.map((r) => r.msg).filter((m): m is Offer => m.type === "offer");
    const hours = supplyView({
      nfts: await mirror.allNfts(collection()),
      offers,
      sellerOf: (p) => (isStorage(p) ? st.accounts.battery : plantSeller(p)),
      zone: LAGOS_ZONE,
      plantZone: zoneOf,
      from: q.from,
      to: q.to,
      now: new Date(),
    });
    const count = hours.reduce((a, h) => a + h.items.length, 0);
    console.log(`supply ${q.from}..${q.to}: ${count} certificates in ${hours.length} hours`);
    res.json({ zone: LAGOS_ZONE, from: q.from, to: q.to, fee: cfg.supplyFeeUSD, facilitator: facilitator.name, generatedAt: new Date().toISOString(), hours });
  } catch (e) {
    console.error("supply failed:", (e as Error).message);
    res.status(503).json({ error: "supply temporarily unavailable; retry" });
  }
});

/**
 * LOG ONLY: how many issuances the issuer's HBAR covers, at the HBAR/USD rate the buyer posted to its audit
 * topic. It never changes a fee, a mint or any other action.
 */
async function coverageLine() {
  try {
    const events = await readAudit(st.topics.audit.buyer!);
    const rate = events.filter((e) => "type" in e && e.type === "rate").at(-1) as { data: { hbarUsd?: unknown } } | undefined;
    const hbarUsd = Number(rate?.data.hbarUsd);
    if (!(hbarUsd >= 0.005 && hbarUsd <= 5)) return console.log("coverage: no usable HBAR/USD rate posted yet");
    const acct = await mirror.get<{ balance: { balance: number } }>(`/accounts/${issuer.id}`);
    const hbar = (acct?.balance.balance ?? 0) / 1e8;
    console.log(`coverage (log only): ${hbar.toFixed(2)} HBAR = $${(hbar * hbarUsd).toFixed(2)} covers ~${Math.floor(hbar / hbarCost.certificate)} issuances at HBAR $${hbarUsd}`);
  } catch (e) {
    console.log(`coverage: unavailable (${(e as Error).message})`);
  }
}
void coverageLine();
setInterval(() => void coverageLine(), 30 * 60_000).unref();

/**
 * Self-funding (mainnet): when the issuer's HBAR covers fewer than floorIssuances certificates, it swaps the
 * USDC it earned from fees for HBAR on SaucerSwap, capped per swap. Runs in the same queue as minting.
 * SELF_FUND=off disables it. One check at start, then every 30 minutes; a failed swap is logged and retried
 * at the next check, never in a loop.
 */
async function selfFund() {
  if (!cfg.saucerswap || process.env.SELF_FUND === "off") return;
  await serial(async () => {
    try {
      const d = await selfFundDecision(issuer.id.toString());
      console.log(`self-funding: ${d.why}`);
      if (!d.swap) return;
      const r = await swapUsdcForHbar(issuer, d.usd);
      const net = r.hbarAfter - r.hbarBefore;
      await audit(st.topics.audit.issuer!, issuer, "issuer", "swap", `swap:${r.swapTx}`, {
        usdc: d.usd,
        hbarPerUsdc: Number(r.quote.hbarPerUsdc.toFixed(4)),
        netHbar: net.toFixed(4),
        gas: r.gas,
        approveTx: r.approveTx,
        tx: r.swapTx,
        why: d.why,
      });
      console.log(`self-funding: HBAR ${r.hbarBefore.toFixed(2)} -> ${r.hbarAfter.toFixed(2)} ${link.tx(r.swapTx)}`);
    } catch (e) {
      console.log(`self-funding: skipped (${(e as Error).message.slice(0, 200)})`);
    }
  });
}
void selfFund();
setInterval(() => void selfFund(), 30 * 60_000).unref();

app.listen(issuerPort, "127.0.0.1", () => {
  console.log(`issuer ${issuer.id} on http://127.0.0.1:${issuerPort} (${cfg.network}), fee ${cfg.issuanceFeeUSD} USD via ${facilitator.name}, payTo ${link.account(issuer.id.toString())}`);
});
