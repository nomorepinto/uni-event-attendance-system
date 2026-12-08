import { NextRequest, NextResponse } from "next/server";
import { revokeRefreshToken } from "@/lib/auth/cognito";
import { clearAuthCookies, REFRESH_COOKIE } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

async function signOut(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (refreshToken) {
    try {
      await revokeRefreshToken(refreshToken);
    } catch (error) {
      console.error("Cognito token revocation failed:", error);
    }
  }

  // Credential-modal sessions end locally: revoke the refresh token, drop the
  // cookies, and send the browser back to the landing page.
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  clearAuthCookies(response.cookies);
  return response;
}

export async function GET(request: NextRequest) {
  return signOut(request);
}

export async function POST(request: NextRequest) {
  return signOut(request);
}
