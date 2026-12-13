import { NextRequest, NextResponse } from "next/server";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/cookie-names";

export function proxy(request: NextRequest) {
  const hasSession =
    request.cookies.has(ACCESS_COOKIE) || request.cookies.has(REFRESH_COOKIE);

  if (hasSession) {
    return NextResponse.next();
  }

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Sign-in now lives in modals on the landing page; send unauthenticated
  // visitors there and remember where they were headed.
  const landing = new URL("/", request.url);
  landing.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(landing);
}

export const config = {
  matcher: [
    "/scan",
    "/scan/:path*",
    "/events",
    "/events/:path*",
    "/organizations",
    "/organizations/:path*",
    "/accounts",
    "/accounts/:path*",
    "/api/accounts",
    "/api/accounts/:path*",
    "/members",
    "/members/:path*",
    "/api/member",
    "/api/member/:path*",
    "/api/members",
    "/api/members/:path*",
    "/api/checkin",
    "/api/checkin/:path*",
    "/api/events",
    "/api/events/:path*",
  ],
};
