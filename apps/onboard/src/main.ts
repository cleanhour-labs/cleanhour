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
import { hederaAccountFor, linkedWallets } from "./wallet.ts";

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
  rules: r.rules,
  fundedUSD: r.fundedUSD,
  txs: r.txs,
});

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "8kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, network: cfg.network, signup: cfg.signupOpen });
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

app.get("/api/me", auth, (_req, res) => {
  const owner = ownerHash(res.locals.user);
  res.json({ agents: listAgents({ all: true }).filter((r) => r.owner === owner).map(publicView) });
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
    res.json(publicView(r));
  } catch (e) {
    if (e instanceof RegistryError) return void res.status(e.status).json({ error: e.message });
    console.error(`join ${name} failed: ${(e as Error).message}`);
    res.status(502).json({ error: "the network refused a step: try again (nothing is created twice)" });
  } finally {
    creating.delete(name);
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

app.listen(port, "127.0.0.1", () => console.log(`onboard API on 127.0.0.1:${port} (${cfg.network})`));
