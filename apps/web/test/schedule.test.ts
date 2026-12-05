import assert from "node:assert/strict";
import { test } from "node:test";
import { checkBody, type ExpectedBuy, type ScheduledBody } from "../lib/schedule.ts";

// The real 4 Dec schedule 0.0.11727597, decoded from the mirror: 4 solar-sim certificates for 1.20 USD.
const n = (x: number) => ({ accountNum: String(x) });
const body = (over: Partial<{ price: number; serials: number[]; to: number; from: number; extra: boolean }> = {}): ScheduledBody => ({
  cryptoTransfer: {
    transfers: { accountAmounts: [] },
    tokenTransfers: [
      { token: { tokenNum: "11718650" }, nftTransfers: [], transfers: [{ accountID: n(11718643), amount: String(over.price ?? 1200000) }, { accountID: n(over.from ?? 11718647), amount: String(-(over.price ?? 1200000)) }] },
      { token: { tokenNum: "11726855" }, transfers: [], nftTransfers: (over.serials ?? [178, 179, 180, 181]).map((s) => ({ senderAccountID: n(11718643), receiverAccountID: n(over.to ?? 11718644), serialNumber: String(s) })) },
      ...(over.extra ? [{ token: { tokenNum: "999" }, transfers: [{ accountID: n(1), amount: "5" }] }] : []),
    ],
  },
});
const want: ExpectedBuy = { scheduleId: "0.0.11727597", serials: [178, 179, 180, 181], priceUSD: 1.2, collection: "0.0.11726855", usdToken: "0.0.11718650", buyer: "0.0.11718644", sellers: ["0.0.11718643"], vault: "0.0.11718647" };

test("schedule check: the recorded purchase passes", () => assert.equal(checkBody(body(), want), null));
test("schedule check: a different price, serial, receiver, payer or token is refused before signing", () => {
  assert.match(checkBody(body({ price: 2_000_000 }), want) ?? "", /price/);
  assert.match(checkBody(body({ serials: [178, 179, 180, 999] }), want) ?? "", /certificates/);
  assert.match(checkBody(body({ to: 666 }), want) ?? "", /other than the buyer/);
  assert.match(checkBody(body({ from: 777 }), want) ?? "", /not the vault/);
  assert.match(checkBody(body({ extra: true }), want) ?? "", /another token/);
  assert.match(checkBody({}, want) ?? "", /not a transfer/);
});
