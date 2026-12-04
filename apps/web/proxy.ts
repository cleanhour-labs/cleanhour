// Every app page needs a signed-in session. The landing page and /login stay public.
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, privyAppId, verifyPrivyToken } from "@/lib/auth";

export async function proxy(req: NextRequest) {
  const appId = privyAppId();
  if (!appId) return NextResponse.next(); // sign-in not set up yet: /login offers the labelled demo
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token && (await verifyPrivyToken(token, appId))) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/app/:path*", "/hours/:path*", "/plants/:path*", "/decisions/:path*", "/certificates/:path*", "/controls/:path*", "/audit/:path*"],
};
