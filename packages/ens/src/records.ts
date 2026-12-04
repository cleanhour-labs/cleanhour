// What each agent name should say. Built from config + state; the setup writes only differences.
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";
import { cfg, keyFor, loadState, persistEnv, usdToken, type AgentRole } from "@cleanhour/hedera";
import { ENS, type Subname } from "./config.ts";
import { accountsKey, CONSENT_TYPES, consentDomain, encodeAccounts, encodeProof, erc7930, longZero, namehash, proofKey, uaid } from "./encode.ts";

export const PLANT_SUBNAMES = ["roof-lagos", "solar-sim", "wind-sim"] as const;
export const isPlant = (s: string): s is (typeof PLANT_SUBNAMES)[number] => (PLANT_SUBNAMES as readonly string[]).includes(s);

/** Which Hedera agent each name is. Plants are sold by the one seller service. */
export const AGENT_OF: Record<Subname, AgentRole> = {
  issuer: "issuer",
  "dc-lagos": "buyer",
  "roof-lagos": "seller",
  "solar-sim": "seller",
  "wind-sim": "seller",
  battery: "battery",
};

/** The agent's Hedera ECDSA key as an EVM account (for the ENSIP-28 consent). Never printed. */
export function agentEvm(role: AgentRole): PrivateKeyAccount {
  return privateKeyToAccount(`0x${keyFor(role).toStringRaw()}` as Hex);
}

/** Sepolia-only key per plant that may write meter-topic and last-reading on that plant's name. */
export const meterKeyEnvFor = (network: string, plant: string) => `${network.toUpperCase()}_METER_${plant.toUpperCase().replace(/-/g, "_")}_KEY`;
export const meterKeyEnv = (plant: string) => meterKeyEnvFor(cfg.network, plant);
export function meterAccount(plant: string, create = false): PrivateKeyAccount {
  const env = meterKeyEnv(plant);
  if (!process.env[env]?.trim()) {
    if (!create) throw new Error(`${env} missing from .env (run pnpm ens:setup)`);
    persistEnv(env, generatePrivateKey());
  }
  return privateKeyToAccount(process.env[env]!.trim() as Hex);
}

export interface Desired {
  text: Record<string, string>;
  data: Record<string, Hex>;
}

const CONSENT_DAYS = 90;
/** Deterministic expiry (UTC midnight + 90 days), so re-running the same day signs the same proof. */
export const consentExpiry = (now = new Date()) => BigInt(Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000) + CONSENT_DAYS * 86400);

function context(sub: Subname): string {
  const demo = "Certificates are demo attestations, not accredited registry certificates.";
  const st = loadState();
  const base = { project: "Cleanhour", network: `hedera ${cfg.network}`, market: st.topics.market };
  const by: Record<Subname, object> = {
    issuer: { ...base, role: "issuer", does: "Checks hourly meter readings against physics (capacity, Open-Meteo sunlight, wind curve) and mints hourly clean-energy certificates; sells a paid supply feed (x402).", audit: st.topics.audit.issuer, note: demo },
    "dc-lagos": { ...base, role: "buyer", does: "A Lagos data center's agent: buys hourly certificates, shifts flexible jobs to clean hours, retires what it claims, under a naira budget with a 2-of-2 human approval for large buys.", audit: st.topics.audit.buyer, note: demo },
    "roof-lagos": { ...base, role: "seller", does: "A real 6 kW rooftop in Lagos (location rounded). Posts hourly readings to its meter topic and sells certificates on the market topic.", note: demo },
    "solar-sim": { ...base, role: "seller", does: "Simulated 2 MW solar farm at Epe, driven by real Open-Meteo weather. Can be run dishonestly to test the checks.", note: demo },
    "wind-sim": { ...base, role: "seller", does: "Simulated offshore wind farm near Lagos, driven by real Open-Meteo wind at 80 m.", note: demo },
    battery: { ...base, role: "storage", does: "Simulated battery: buys midday certificates, which the issuer retires into its state of charge; sells storage-discharge certificates in the evening, minted only within what it physically holds (the issuer's ledger).", note: demo },
  };
  if (sub === "solar-sim" || sub === "wind-sim") {
    const kw = cfg.plants[sub].capacityKw;
    (by[sub] as { does: string }).does = (by[sub] as { does: string }).does.replace("2 MW", `${kw / 1000} MW`);
  }
  return JSON.stringify(by[sub]);
}

/** Desired records for one name. Signing the consent needs the agent's key from .env. */
export async function desiredRecords(sub: Subname, fullName: string, now = new Date()): Promise<Desired> {
  const st = loadState();
  const role = AGENT_OF[sub];
  const hederaId = st.accounts[role];
  if (!hederaId) throw new Error(`no ${role} account in Hedera state`);
  const text: Record<string, string> = {
    "agent-context": context(sub),
    "hedera-account": `${cfg.x402Network}:${hederaId}`,
    uaid: uaid({ registry: "cleanhour", name: fullName, version: "1.0.0", protocol: "rest", nativeId: `${cfg.x402Network}:${hederaId}`, skills: [17] }),
  };
  if (isPlant(sub)) {
    const p = cfg.plants[sub];
    Object.assign(text, {
      "grid-zone": p.zone,
      tech: p.tech,
      "capacity-kw": String(p.capacityKw),
      lat: p.lat.toFixed(2),
      lon: p.lon.toFixed(2),
      place: p.place,
      "meter-topic": st.topics.meter[sub] ?? "",
    });
  }
  // The front end can discover everything from issuer.<name>.eth: collection, USD token and topics.
  if (sub === "battery") {
    const b = cfg.storage["battery-sim"];
    Object.assign(text, {
      "grid-zone": b.zone,
      tech: "storage",
      "capacity-kwh": String(b.capacityKwh),
      "max-kw": String(b.maxKw),
      efficiency: String(b.efficiency),
      lat: b.lat.toFixed(2),
      lon: b.lon.toFixed(2),
      place: b.place,
    });
  }
  if (sub === "issuer")
    Object.assign(text, {
      "market-topic": st.topics.market ?? "",
      "audit-topic": st.topics.audit.issuer ?? "",
      "certificate-collection": st.collection ?? "",
      "usd-token": usdToken(),
      "seller-audit-topic": st.topics.audit.seller ?? "",
    });
  if (sub === "dc-lagos") Object.assign(text, { "audit-topic": st.topics.audit.buyer ?? "", "grid-zone": "NG-LAGOS" });

  // Never write an empty value: a missing topic id must not blank a record that's already set.
  for (const [k, v] of Object.entries(text)) if (!v) delete text[k];

  // ENSIP-28: the agent's signing key (its Hedera ECDSA key, as an EVM account on Hedera's EVM chain id) consents.
  const evm = agentEvm(role);
  const expiresAt = consentExpiry(now);
  const signature = await evm.signTypedData({
    domain: consentDomain(ENS.chainId),
    types: CONSENT_TYPES,
    primaryType: "Consent",
    message: { node: namehash(fullName), accountChainId: BigInt(cfg.evmChainId), account: evm.address, expiresAt },
  });
  const data: Record<string, Hex> = {
    [accountsKey(cfg.evmChainId)]: encodeAccounts([evm.address]),
    [proofKey(cfg.evmChainId, evm.address)]: encodeProof(expiresAt, signature),
  };
  // ENSIP-31: paid in the USD token on Hedera (its long-zero EVM address on chain 295/296).
  if (sub !== "dc-lagos") data["payment-preference"] = erc7930(cfg.evmChainId, longZero(usdToken()));
  return { text, data };
}
