import { NextRequest, NextResponse } from "next/server";
import { revokeRefreshToken } from "@/lib/auth/cognito";
import { enqueueRevoke, shouldQueue } from "@/lib/auth/cognito-queue";
import { clearAuthCookies, REFRESH_COOKIE } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

async function signOut(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (refreshToken) {
    try {
      // Revocation has no user-facing result, so it is a clean fire-and-forget
      // candidate; the consumer drains it at a controlled rate. On a queue
      // write failure we revoke inline so sign-out still invalidates the token.
      if (shouldQueue("revoke")) {
        try {
          await enqueueRevoke(refreshToken);
        } catch (queueError) {
          console.error(
            "Queueing revoke failed; falling back to direct revoke:",
            queueError,
          );
          await revokeRefreshToken(refreshToken);
        }
      } else {
        await revokeRefreshToken(refreshToken);
      }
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
