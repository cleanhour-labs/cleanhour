// Forwards the signed-in person's requests to the sign-up API on the VPS. The browser sends its fresh Privy access
// token; the API checks it against Privy. Only these paths pass through.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { apiBase } from "@/lib/agents";
import { NET_COOKIE, netOf } from "@/lib/network";

const ALLOWED = new Set(["GET me", "POST join/buyer", "POST join/seller", "POST approve/prepare", "POST approve/submit"]);

async function forward(req: Request, method: "GET" | "POST", path: string[]) {
  const p = path.join("/");
  if (!ALLOWED.has(`${method} ${p}`)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return NextResponse.json({ error: "wrong origin" }, { status: 403 });
  const token = req.headers.get("x-privy-token") ?? "";
  if (!token || token.length > 4096) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  const body = method === "POST" ? await req.text() : undefined;
  if (body && body.length > 8000) return NextResponse.json({ error: "too large" }, { status: 413 });
  try {
    // The network the visitor chose (header switch): testnet and mainnet have separate sign-up services.
    const net = netOf((await cookies()).get(NET_COOKIE)?.value);
    const res = await fetch(`${apiBase(net)}/api/${p}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(p === "join/buyer" ? 90_000 : 30_000),
    });
    return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
  } catch {
    return NextResponse.json({ error: "the agent service did not answer: try again" }, { status: 502 });
  }
}

export const maxDuration = 90;
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return forward(req, "GET", (await ctx.params).path);
}
export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return forward(req, "POST", (await ctx.params).path);
}
