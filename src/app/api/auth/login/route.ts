import { NextRequest, NextResponse } from "next/server";
import {
  CognitoError,
  cognitoErrorMessage,
  completeNewPassword,
  login as cognitoLogin,
} from "@/lib/auth/cognito";
import {
  applyTokenCookies,
  resolveRole,
  verifyAccessToken,
} from "@/lib/auth/session";
import { getMember } from "@/lib/dynamodb/members";

export const dynamic = "force-dynamic";

function readString(body: unknown, key: string): string {
  return typeof body === "object" &&
    body !== null &&
    key in body &&
    typeof (body as Record<string, unknown>)[key] === "string"
    ? String((body as Record<string, unknown>)[key])
    : "";
}

function errorResponse(error: unknown) {
  const code = error instanceof CognitoError ? error.code : "Generic";
  return NextResponse.json(
    { error: cognitoErrorMessage(code), code },
    { status: code === "UserNotConfirmedException" ? 409 : 401 },
  );
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const email = readString(body, "email").trim().toLocaleLowerCase("en-US");
  const password = readString(body, "password");
  const session = readString(body, "session");
  const newPassword = readString(body, "newPassword");

  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }

  try {
    let tokens;

    if (session && newPassword) {
      tokens = await completeNewPassword({ email, newPassword, session });
    } else {
      if (!password) {
        return NextResponse.json(
          { error: "Email and password are required" },
          { status: 400 },
        );
      }

      const result = await cognitoLogin(email, password);

      if (result.status === "new_password") {
        return NextResponse.json(
          { challenge: "NEW_PASSWORD_REQUIRED", session: result.session },
          { status: 200 },
        );
      }

      tokens = result.tokens;
    }

    const verified = await verifyAccessToken(tokens.accessToken);

    if (verified.status !== "ok") {
      return NextResponse.json(
        { error: "Could not establish a session. Please try again." },
        { status: 401 },
      );
    }

    const role = resolveRole(verified.groups);

    // Fallback for a member whose DynamoDB profile item is missing (e.g. an
    // account created outside this flow, or one whose item was cleared): send
    // them to the ticket page in re-registration mode so they can enter their
    // student details again. A DynamoDB read failure must never block a valid
    // login, so treat any error as "not missing" and fall through normally.
    let profileMissing = false;
    if (role === "attendee") {
      try {
        profileMissing = !(await getMember(email));
      } catch (memberError) {
        console.error("Could not check the member profile after login:", memberError);
      }
    }

    const redirect =
      role === "attendee"
        ? profileMissing
          ? "/dashboard?re-register=1"
          : "/dashboard"
        : "/scan";

    const response = NextResponse.json({ role, redirect, profileMissing });
    applyTokenCookies(response.cookies, tokens);
    return response;
  } catch (error) {
    console.error("Login failed:", error);
    return errorResponse(error);
  }
}
