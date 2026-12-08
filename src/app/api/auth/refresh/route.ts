import { NextRequest, NextResponse } from "next/server";
import { refreshAccessToken } from "@/lib/auth/cognito";
import {
  applyTokenCookies,
  clearAuthCookies,
  REFRESH_COOKIE,
  verifyAccessToken,
} from "@/lib/auth/session";

export const dynamic = "force-dynamic";

function toLanding(request: NextRequest, nextPath: string): NextResponse {
  const landing = new URL("/", request.url);
  landing.searchParams.set("next", nextPath);
  return NextResponse.redirect(landing);
}

export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("next");
  const nextPath =
    requested && requested.startsWith("/") && !requested.startsWith("//")
      ? requested
      : "/";
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (!refreshToken) {
    // No session to refresh: sign in from the landing page.
    const response = toLanding(request, nextPath);
    clearAuthCookies(response.cookies);
    return response;
  }

  try {
    const tokens = await refreshAccessToken(refreshToken);
    const verified = await verifyAccessToken(tokens.accessToken);

    if (verified.status !== "ok") {
      throw new Error(`Refreshed access token was ${verified.status}`);
    }

    const response = NextResponse.redirect(new URL(nextPath, request.url));
    applyTokenCookies(response.cookies, tokens);
    return response;
  } catch (error) {
    console.error("Cognito refresh failed:", error);
    const response = toLanding(request, nextPath);
    clearAuthCookies(response.cookies);
    return response;
  }
}
