import assert from "node:assert/strict";
import { test } from "node:test";
import { privyAppId, safeNext, verifyPrivyToken } from "../lib/auth.ts";

test("after sign-in, only same-site app paths are allowed", () => {
  assert.equal(safeNext("/hours?h=2026-12-03T12Z"), "/hours?h=2026-12-03T12Z");
  assert.equal(safeNext("/certificates/213"), "/certificates/213");
  for (const bad of [undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "/login?next=/app", "/api/session", "app"]) assert.equal(safeNext(bad), "/app", String(bad));
});

test("sign-in is off unless a well-formed Privy app id is set", () => {
  const old = process.env.PRIVY_APP_ID;
  delete process.env.PRIVY_APP_ID;
  assert.equal(privyAppId(), null);
  process.env.PRIVY_APP_ID = "../../etc";
  assert.equal(privyAppId(), null);
  process.env.PRIVY_APP_ID = " cm0abcdefghijklmnopqrstuv ";
  assert.equal(privyAppId(), "cm0abcdefghijklmnopqrstuv");
  if (old === undefined) delete process.env.PRIVY_APP_ID;
  else process.env.PRIVY_APP_ID = old;
});

test("a token that is not a Privy-signed JWT is refused without a network call", async () => {
  assert.equal(await verifyPrivyToken("not-a-jwt", "cm0abcdefghijklmnopqrstuv"), null);
});
