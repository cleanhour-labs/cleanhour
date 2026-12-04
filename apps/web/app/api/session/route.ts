// Turns a Privy access token into an HttpOnly session cookie, after checking it. DELETE signs out.
import { NextResponse } from "next/server";
import { SESSION_COOKIE, privyAppId, verifyPrivyToken } from "@/lib/auth";

function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const appId = privyAppId();
  if (!appId) return NextResponse.json({ error: "sign-in is not set up" }, { status: 404 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "wrong origin" }, { status: 403 });
  let token: unknown;
  try {
    token = ((await req.json()) as { token?: unknown }).token;
  } catch {
    token = undefined;
  }
  if (typeof token !== "string" || token.length > 4096) return NextResponse.json({ error: "no token" }, { status: 400 });
  const v = await verifyPrivyToken(token, appId);
  if (!v) return NextResponse.json({ error: "sign-in could not be checked" }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(60, v.exp - Math.floor(Date.now() / 1000)),
  });
  return res;
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "wrong origin" }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
