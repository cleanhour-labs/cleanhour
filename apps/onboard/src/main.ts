// Sign-up + one-click approval API, behind Caddy on the VPS. The website's server calls it with the
// signed-in person's Privy access token; we check that token against Privy's public keys and never trust an
// address or key the browser claims: the owner's key is recovered from their wallet's signature.
import express, { type NextFunction, type Request, type Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { RegistryError, cfg, createBuyerAgent, listAgents, loadAgent, ownerHash, type AgentRecord } from "@cleanhour/hedera";
import { ApproveError, prepare, submit } from "./approve.ts";
import { signerKey, signupHash } from "./keys.ts";
import { parseRules, RulesError } from "./rules.ts";
import { Limiter } from "./limits.ts";
import { RetireError, retireAgent } from "./retire.ts";
import { livePower } from "./live-power.ts";
import { hederaAccountFor, linkedWallets } from "./wallet.ts";
import { ownerJoinStep } from "./owner-join.ts";
import { WithdrawError, destinationWallets, ownAccount, ownedPlant, preview, withdraw } from "./withdraw.ts";
import { AllowanceError, allowanceParties, confirmChange, current as currentAllowance, parseDays, prepareChange } from "./allowance.ts";
import crypto from "node:crypto";
import { checkStation, createPlant, parsePlant, PlantError, pushTokenHash, queueBuyerEns, resumeEns, sourcesAllowed } from "./plants.ts";
import { hourLabel, isComplete, loadPlant, parseHour, registeredPlants, savePushed, type PlantRecord } from "@cleanhour/hedera";

const appId = process.env.PRIVY_APP_ID?.trim() ?? "";
const invite = process.env.SIGNUP_INVITE_CODE?.trim() ?? "";
const appSecret = process.env.PRIVY_APP_SECRET?.trim() ?? ""; // only to read which wallets a person signed in with
const port = Number(process.env.ONBOARD_PORT ?? 4041);
if (!/^[A-Za-z0-9_-]{8,64}$/.test(appId)) throw new Error("PRIVY_APP_ID missing from .env");
if (invite.length < 4) throw new Error("SIGNUP_INVITE_CODE missing from .env (4+ characters)");

const jwks = createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${appId}/jwks.json`), { timeoutDuration: 5000 });
async function userOf(req: Request): Promise<string | null> {
  const h = req.headers.authorization ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: "privy.io", audience: appId });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

const joinHour = new Limiter(5, 3_600_000);
const checkLimit = new Limiter(6, 60_000); // station checks per person per minute (each may cost a Deye call)
const joinDay = new Limiter(30, 86_400_000);
const perUser = new Limiter(30, 60_000);
const creating = new Set<string>();

const publicView = (r: AgentRecord) => ({
  name: r.name,
  createdAt: r.createdAt,
  status: r.status,
  accounts: r.accounts,
  auditTopic: r.auditTopic,
  approverKey: r.approverKey,
  approverAccount: r.approverAccount,
  custody: r.custody ?? "server",
  ens: r.ens ? { status: r.ens.status, name: r.ens.name } : undefined,
  rules: r.rules,
  fundedUSD: r.fundedUSD,
  txs: r.txs,
});

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "8kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, network: cfg.network, signup: cfg.signupOpen, buyers: cfg.signupOpen ? "funded" : cfg.ownerBuyers ? "own-wallet" : false, meterSources: sourcesAllowed() });
});

const plantView = (r: PlantRecord) => ({
  name: r.name,
  createdAt: r.createdAt,
  status: r.status,
  spec: r.spec,
  meter: { source: r.meter.source, connectedAt: r.meter.connectedAt },
  accounts: r.accounts,
  meterTopic: r.meterTopic,
  auditTopic: r.auditTopic,
  ens: r.ens ? { status: r.ens.status, name: r.ens.name } : undefined,
  fundedUSD: r.fundedUSD,
  txs: r.txs,
});
app.get("/api/plants", (_req, res) => {
  res.json({ plants: registeredPlants().filter((r) => r.status === "active").map(plantView) });
});
app.get("/api/plants/:name", (req, res) => {
  const r = loadPlant(String(req.params.name));
  if (!r || r.status === "retired") return void res.status(404).json({ error: "no such plant" });
  res.json(plantView(r));
});

// Live output of a vendor-read plant (watts now, from Deye; cached 5 minutes, not certified). Public: no ids in it.
app.get("/api/live/:name", async (req, res) => {
  const name = String(req.params.name);
  if (!/^[a-z0-9-]{3,24}$/.test(name)) return void res.status(404).json({ error: "no such plant" });
  const v = await livePower(name).catch(() => null);
  if (!v) return void res.status(404).json({ error: "no live reading for this plant" });
  res.set("cache-control", "public, max-age=60").json(v);
});

// A plant's own meter pushes its hourly reading (self-reported). The token was shown once at sign-up.
const pushLimit = new Limiter(60, 3_600_000);
app.post("/api/meter/:name", (req, res) => {
  const r = loadPlant(String(req.params.name));
  const h = req.headers.authorization ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!r || r.status !== "active" || r.meter.source !== "push" || !r.meter.tokenHash || !token || token.length > 100) return void res.status(401).json({ error: "unknown plant or token" });
  const want = Buffer.from(r.meter.tokenHash, "hex");
  const got = Buffer.from(pushTokenHash(token), "hex");
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return void res.status(401).json({ error: "unknown plant or token" });
  if (!pushLimit.take(r.name)) return void res.status(429).json({ error: "at most 60 readings an hour" });
  const b = req.body as { hour?: unknown; kWh?: unknown };
  const kWh = Number(b.kWh);
  if (typeof b.hour !== "string") return void res.status(400).json({ error: "hour: the UTC hour, e.g. 2026-12-05T10Z" });
  try {
    parseHour(b.hour);
  } catch {
    return void res.status(400).json({ error: "hour: the UTC hour, e.g. 2026-12-05T10Z" });
  }
  if (!isComplete(b.hour, new Date())) return void res.status(400).json({ error: "that hour has not ended yet" });
  if (b.hour < hourLabel(new Date(Date.now() - 48 * 3_600_000))) return void res.status(400).json({ error: "older than 48 hours" });
  if (!Number.isFinite(kWh) || kWh < 0 || kWh > r.spec.capacityKw * 1.05) return void res.status(400).json({ error: `kWh must be 0 to ${r.spec.capacityKw * 1.05} (the plant's size for one hour)` });
  const saved = savePushed(r.name, b.hour, Math.round(kWh * 1000) / 1000);
  res.status(saved ? 201 : 409).json(saved ? { ok: true, note: "posted to the meter topic at the next run; the issuer checks it against the weather" } : { error: "that hour already has a reading" });
});
app.get("/api/agents", (_req, res) => {
  res.json({ agents: listAgents().map(publicView) });
});
app.get("/api/agents/:name", (req, res) => {
  const r = loadAgent(String(req.params.name));
  if (!r || r.status === "retired") return void res.status(404).json({ error: "no such agent" });
  res.json(publicView(r));
});

// Everything below needs a signed-in person.
async function auth(req: Request, res: Response, next: NextFunction) {
  const user = await userOf(req);
  if (!user) return void res.status(401).json({ error: "sign in first" });
  if (!perUser.take(user)) return void res.status(429).json({ error: "slow down" });
  res.locals.user = user;
  next();
}

// Fleet plants shown read-only under an owner's wallet ("roof-lagos:0xabc..,other:0xdef.."): the plant keeps running
// on our key; the wallet only sees it in its list. Matched against the wallets Privy says the person signed in with.
const fleetOwners = (process.env.FLEET_PLANT_OWNERS ?? "")
  .split(",")
  .map((x) => x.trim().split(":"))
  .filter(([p, a]) => p in cfg.plants && /^0x[0-9a-fA-F]{40}$/.test(a ?? ""))
  .map(([p, a]) => [p, a.toLowerCase()] as const);

async function fleetFor(user: string) {
  if (!fleetOwners.length || !appSecret) return [];
  const mine = new Set(await linkedWallets(user, appId, appSecret).catch(() => [] as string[]));
  return fleetOwners
    .filter(([, a]) => mine.has(a))
    .map(([name]) => {
      const s = cfg.plants[name];
      return { name, fleet: true, spec: { tech: s.tech, capacityKw: s.capacityKw, place: s.place }, meter: { source: s.simulated ? "sim" : "deye" } };
    });
}

app.get("/api/me", auth, async (_req, res) => {
  const owner = ownerHash(res.locals.user);
  const fleet = await fleetFor(res.locals.user as string);
  res.json({ agents: listAgents({ all: true }).filter((r) => r.owner === owner).map(publicView), plants: [...fleet, ...registeredPlants().filter((r) => r.owner === owner).map(plantView)] });
});

// Step 1 of a plant sign-up, so the page can say what it's waiting on: the form's rules and (for Deye) that the
// station is real, shared with us and not already selling. Nothing is created or spent. Sign-up re-checks.
app.post("/api/join/seller/check", auth, async (req, res) => {
  const b = req.body as { invite?: unknown; plant?: unknown };
  if (typeof b.invite !== "string" || b.invite !== invite) return void res.status(401).json({ error: "wrong invite code" });
  if (!checkLimit.take(res.locals.user as string)) return void res.status(429).json({ error: "too many checks: wait a minute" });
  try {
    const input = parsePlant(b.plant);
    if (!sourcesAllowed().includes(input.source)) throw new PlantError(403, "that meter type is not allowed on this network");
    const taken = loadPlant(input.name);
    if (taken && taken.owner !== ownerHash(res.locals.user as string)) throw new PlantError(409, "that name is taken");
    await checkStation(input);
    res.json({ ok: true });
  } catch (e) {
    res.status(e instanceof PlantError ? e.status : 400).json({ error: (e as Error).message });
  }
});

app.post("/api/join/seller", auth, async (req, res) => {
  const user = res.locals.user as string;
  const b = req.body as { invite?: unknown; plant?: unknown };
  if (typeof b.invite !== "string" || b.invite !== invite) return void res.status(401).json({ error: "wrong invite code" });
  let input;
  try {
    input = parsePlant(b.plant);
  } catch (e) {
    return void res.status(e instanceof PlantError ? e.status : 400).json({ error: (e as Error).message });
  }
  if (!loadPlant(input.name) && (!joinHour.take("all") || !joinDay.take("all"))) return void res.status(429).json({ error: "too many sign-ups right now: try again later" });
  if (creating.has(input.name)) return void res.status(409).json({ error: "already being created" });
  creating.add(input.name);
  try {
    const { plant, pushToken } = await createPlant(input, user, (s) => console.log(s));
    res.json({ ...plantView(plant), ...(pushToken ? { pushToken } : {}) });
  } catch (e) {
    if (e instanceof PlantError) return void res.status(e.status).json({ error: e.message });
    console.error(`plant ${input.name} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused a step: try again (nothing is created twice)" });
  } finally {
    creating.delete(input.name);
  }
});

app.post("/api/join/buyer", auth, async (req, res) => {
  const user = res.locals.user as string;
  const b = req.body as { invite?: unknown; name?: unknown; signature?: unknown; rules?: unknown; approver?: unknown; wallet?: unknown };
  if (typeof b.invite !== "string" || b.invite !== invite) return void res.status(401).json({ error: "wrong invite code" });
  if (!cfg.signupOpen) return void res.status(403).json({ error: "sign-up is closed on this network" });
  const name = typeof b.name === "string" ? b.name.trim().toLowerCase() : "";
  let rules;
  try {
    rules = parseRules(b.rules);
  } catch (e) {
    return void res.status(400).json({ error: (e as RulesError).message });
  }
  let approverKey: string;
  let approverAccount: string | undefined;
  if (b.approver === "hedera") {
    // Their own Hedera account (HashPack): the wallet must be one Privy saw them sign in with.
    const wallet = typeof b.wallet === "string" ? b.wallet.toLowerCase() : "";
    if (!appSecret) return void res.status(503).json({ error: "wallet accounts are not set up on this server" });
    try {
      const mine = await linkedWallets(user, appId, appSecret);
      if (!mine.includes(wallet)) return void res.status(403).json({ error: "that wallet is not one you signed in with" });
      const acct = await hederaAccountFor(wallet);
      if (!acct) return void res.status(400).json({ error: "no Hedera account with an ECDSA key for that wallet on this network" });
      approverKey = acct.key;
      approverAccount = acct.account;
    } catch (e) {
      console.error(`wallet lookup failed: ${(e as Error).message}`);
      return void res.status(502).json({ error: "could not check your wallet: try again" });
    }
  } else {
    if (typeof b.signature !== "string") return void res.status(400).json({ error: "wallet signature missing" });
    try {
      approverKey = await signerKey(signupHash(name, user), b.signature);
    } catch {
      return void res.status(400).json({ error: "bad wallet signature" });
    }
  }
  const existing = loadAgent(name);
  if (!existing && (!joinHour.take("all") || !joinDay.take("all"))) return void res.status(429).json({ error: "too many sign-ups right now: try again later" });
  if (creating.has(name)) return void res.status(409).json({ error: "already being created" });
  creating.add(name);
  try {
    const r = await createBuyerAgent({ name, ownerId: user, approverKey, approverAccount, rules, usdPerNgn: 1 / 1350 }, (s) => console.log(s));
    queueBuyerEns(r.name, (s) => console.log(s));
    res.json(publicView(r));
  } catch (e) {
    if (e instanceof RegistryError) return void res.status(e.status).json({ error: e.message });
    console.error(`join ${name} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused a step: try again (nothing is created twice)" });
  } finally {
    creating.delete(name);
  }
});

// Owner-funded buyer (real money): the owner's wallet signs and pays each step; we hold nothing of theirs.
app.post("/api/join/buyer/owner", auth, async (req, res) => {
  const user = res.locals.user as string;
  const b = req.body as { invite?: unknown; name?: unknown; rules?: unknown; wallet?: unknown };
  if (typeof b.invite !== "string" || b.invite !== invite) return void res.status(401).json({ error: "wrong invite code" });
  const name = typeof b.name === "string" ? b.name.trim().toLowerCase() : "";
  let rules;
  try {
    rules = parseRules(b.rules);
  } catch (e) {
    return void res.status(400).json({ error: (e as RulesError).message });
  }
  const wallet = typeof b.wallet === "string" ? b.wallet.toLowerCase() : "";
  if (!appSecret) return void res.status(503).json({ error: "wallet accounts are not set up on this server" });
  let acct: { account: string; key: string } | null;
  try {
    if (!(await linkedWallets(user, appId, appSecret)).includes(wallet)) return void res.status(403).json({ error: "that wallet is not one you signed in with" });
    acct = await hederaAccountFor(wallet);
  } catch (e) {
    console.error(`wallet lookup failed: ${(e as Error).message}`);
    return void res.status(502).json({ error: "could not check your wallet: try again" });
  }
  if (!acct) return void res.status(400).json({ error: "no Hedera account with an ECDSA key for that wallet on this network" });
  if (!loadAgent(name) && (!joinHour.take("all") || !joinDay.take("all"))) return void res.status(429).json({ error: "too many sign-ups right now: try again later" });
  if (creating.has(name)) return void res.status(409).json({ error: "already working on it" });
  creating.add(name);
  try {
    const step = await ownerJoinStep({ name, ownerId: user, ownerAccount: acct.account, ownerKey: acct.key, rules, usdPerNgn: 1 / 1350 }, (s) => console.log(s));
    if (step.step === "done") queueBuyerEns(name, (s) => console.log(s));
    res.json({ step: step.step, bytes: step.bytes, summary: step.summary, payer: acct.account, ...(step.agent ? { agent: publicView(step.agent) } : {}) });
  } catch (e) {
    if (e instanceof RegistryError) return void res.status(e.status).json({ error: e.message });
    console.error(`owner join ${name} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused a step: try again (nothing is created twice)" });
  } finally {
    creating.delete(name);
  }
});

// A plant owner withdraws the plant's earnings to their own HashPack account (never one named in the request).
const withdrawHour = new Limiter(3, 3_600_000);
async function withdrawTarget(req: Request, res: Response) {
  const user = res.locals.user as string;
  const plant = ownedPlant(String(req.params.name), loadPlant(String(req.params.name)), ownerHash(user));
  if (!appSecret) throw new WithdrawError(503, "wallet accounts are not set up on this server");
  let linked: string[];
  try {
    linked = await linkedWallets(user, appId, appSecret);
  } catch (e) {
    console.error(`wallet lookup failed: ${(e as Error).message}`);
    throw new WithdrawError(502, "could not check your wallet: try again");
  }
  const to = await ownAccount(destinationWallets(linked, req.method === "POST" ? req.body : { wallet: req.query.wallet }), hederaAccountFor);
  return { plant, to };
}
const withdrawFail = (res: Response, name: string, e: unknown) => {
  if (e instanceof WithdrawError) return void res.status(e.status).json({ error: e.message });
  console.error(`withdraw ${name} failed: ${(e as Error).message}`);
  res.status(502).json({ error: "the network refused the withdrawal: try again (a retry never sends twice the balance)" });
};
app.get("/api/plants/:name/withdraw", auth, async (req, res) => {
  try {
    const { plant, to } = await withdrawTarget(req, res);
    const p = await preview(plant, to);
    res.json({ available: p.available, kept: p.kept, to });
  } catch (e) {
    withdrawFail(res, String(req.params.name), e);
  }
});
app.post("/api/plants/:name/withdraw", auth, async (req, res) => {
  try {
    const { plant, to } = await withdrawTarget(req, res);
    if (!withdrawHour.take(plant.name)) return void res.status(429).json({ error: "at most 3 withdrawals an hour" });
    res.json(await withdraw(plant, to, (s) => console.log(s)));
  } catch (e) {
    withdrawFail(res, String(req.params.name), e);
  }
});

// Retire a buyer agent (owner only): it stops trading; an owner-funded agent's leftover HBAR goes back to the owner.
app.post("/api/agents/:name/retire", auth, async (req, res) => {
  const name = String(req.params.name);
  try {
    res.json(await retireAgent(name, ownerHash(res.locals.user as string), (s) => console.log(s)));
  } catch (e) {
    if (e instanceof RetireError) return void res.status(e.status).json({ error: e.message });
    console.error(`retire ${name} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused a step: try again (nothing is sent twice)" });
  }
});

// Owner-funded agent: the owner changes or stops its USDC allowance; their wallet signs, we check the receipt.
const USD_PER_NGN = 1 / 1350; // as at sign-up
const allowanceFail = (res: Response, name: string, e: unknown) => {
  if (e instanceof AllowanceError) return void res.status(e.status).json({ error: e.message });
  console.error(`allowance ${name} failed: ${(e as Error).message}`);
  res.status(502).json({ error: "could not reach the network: try again" });
};
app.get("/api/agents/:name/allowance", auth, async (req, res) => {
  try {
    const { record } = allowanceParties(loadAgent(String(req.params.name)), ownerHash(res.locals.user));
    res.json(await currentAllowance(record, USD_PER_NGN));
  } catch (e) {
    allowanceFail(res, String(req.params.name), e);
  }
});
app.post("/api/agents/:name/allowance", auth, (req, res) => {
  try {
    const days = parseDays((req.body as { days?: unknown }).days);
    res.json(prepareChange(String(req.params.name), ownerHash(res.locals.user), days, USD_PER_NGN));
  } catch (e) {
    allowanceFail(res, String(req.params.name), e);
  }
});
app.post("/api/agents/:name/allowance/confirm", auth, async (req, res) => {
  try {
    res.json(await confirmChange(String(req.params.name), ownerHash(res.locals.user), (s) => console.log(s)));
  } catch (e) {
    allowanceFail(res, String(req.params.name), e);
  }
});

const ID = /^0\.0\.\d{1,12}$/;
app.post("/api/approve/prepare", auth, async (req, res) => {
  const { agent, scheduleId } = req.body as { agent?: unknown; scheduleId?: unknown };
  if (typeof agent !== "string" || typeof scheduleId !== "string" || !ID.test(scheduleId)) return void res.status(400).json({ error: "agent and scheduleId needed" });
  try {
    res.json(await prepare(agent, scheduleId));
  } catch (e) {
    if (e instanceof ApproveError) return void res.status(e.status).json({ error: e.message });
    console.error(`prepare ${scheduleId} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "could not read the schedule: try again" });
  }
});
app.post("/api/approve/submit", auth, async (req, res) => {
  const { agent, scheduleId, signature } = req.body as { agent?: unknown; scheduleId?: unknown; signature?: unknown };
  if (typeof agent !== "string" || typeof scheduleId !== "string" || !ID.test(scheduleId) || typeof signature !== "string") return void res.status(400).json({ error: "agent, scheduleId and signature needed" });
  try {
    res.json(await submit(agent, scheduleId, signature));
  } catch (e) {
    if (e instanceof ApproveError) return void res.status(e.status).json({ error: e.message });
    console.error(`submit ${scheduleId} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused the approval: try again" });
  }
});

app.listen(port, "127.0.0.1", () => {
  console.log(`onboard API on 127.0.0.1:${port} (${cfg.network})`);
  resumeEns((s) => console.log(s)); // finish any plant name a restart interrupted
});
