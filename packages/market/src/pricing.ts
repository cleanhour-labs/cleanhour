// Seller pricing rule (by its own supply): an hour below 50 % of the plant's best hour so far that
// Lagos day is scarce and priced x1.25; otherwise the base price. Price = kWh x USD/MWh, rounded UP to 1 unit.
import { cfg, fromUnits, kwhToWh, market, toUnits } from "@cleanhour/hedera";

export interface Priced {
  usdPerMWh: string;
  units: bigint;
  priceUSD: string;
  rule: "scarce" | "normal";
}

/** `bestKwhSoFar` = the plant's largest hour so far that Lagos day, this hour included. */
export function priceOffer(kWh: string, bestKwhSoFar: number, baseUsdPerMWh = cfg.usdPerMWh): Priced {
  const scarce = Number(kWh) < bestKwhSoFar * market.scarceShare;
  const rateUnits = scarce ? (toUnits(baseUsdPerMWh) * BigInt(Math.round(market.scarceMultiplier * 100))) / 100n : toUnits(baseUsdPerMWh);
  const wh = kwhToWh(kWh);
  let units = (wh * rateUnits + 999_999n) / 1_000_000n; // ceil; 1 MWh = 1e6 Wh
  if (units < 1n) units = 1n;
  return { usdPerMWh: fromUnits(rateUnits), units, priceUSD: fromUnits(units), rule: scarce ? "scarce" : "normal" };
}
