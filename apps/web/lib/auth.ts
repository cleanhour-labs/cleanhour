// Sign-in with Privy. The browser signs in with Privy (email, Google or a wallet); the server only
// checks Privy's access token against Privy's public keys, so no Privy secret lives here. The checked
// token is kept in an HttpOnly cookie and re-checked on every app request.
import { createRemoteJWKSet, jwtVerify } from "jose";

export const SESSION_COOKIE = "ch_session";

/** The Privy app id (public). null means sign-in is not set up and the app is open as a demo. */
export function privyAppId(): string | null {
  const id = process.env.PRIVY_APP_ID?.trim();
  return id && /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null;
}

let keys: { appId: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

export async function verifyPrivyToken(token: string, appId: string): Promise<{ sub: string; exp: number } | null> {
  if (!keys || keys.appId !== appId) keys = { appId, set: createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${appId}/jwks.json`)) };
  try {
    const { payload } = await jwtVerify(token, keys.set, { issuer: "privy.io", audience: appId });
    return typeof payload.sub === "string" && typeof payload.exp === "number" ? { sub: payload.sub, exp: payload.exp } : null;
  } catch {
    return null;
  }
}

/** Only same-site app paths are allowed as the place to land after sign-in. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/app";
  if (next.startsWith("/login") || next.startsWith("/api")) return "/app";
  return next.slice(0, 300);
}
