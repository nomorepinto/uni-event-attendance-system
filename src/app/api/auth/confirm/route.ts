import { NextRequest, NextResponse } from "next/server";
import {
  CognitoError,
  cognitoErrorMessage,
  confirmSignUp,
  resendConfirmationCode,
} from "@/lib/auth/cognito";

export const dynamic = "force-dynamic";

function readString(body: unknown, key: string): string {
  return typeof body === "object" &&
    body !== null &&
    key in body &&
    typeof (body as Record<string, unknown>)[key] === "string"
    ? String((body as Record<string, unknown>)[key])
    : "";
}

/**
 * POST { email, code } confirms a pending sign-up.
 * POST { email, resend: true } requests a fresh confirmation code.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const email = readString(body, "email").trim().toLocaleLowerCase("en-US");
  const code = readString(body, "code").trim();
  const resend =
    typeof body === "object" &&
    body !== null &&
    "resend" in body &&
    (body as { resend: unknown }).resend === true;

  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }

  if (!resend && !code) {
    return NextResponse.json(
      { error: "Enter the 6-digit confirmation code" },
      { status: 400 },
    );
  }

  try {
    if (resend) {
      await resendConfirmationCode(email);
    } else {
      await confirmSignUp(email, code);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Sign-up confirmation failed:", error);
    const errorCode = error instanceof CognitoError ? error.code : "Generic";
    return NextResponse.json(
      { error: cognitoErrorMessage(errorCode), code: errorCode },
      { status: 400 },
    );
  }
}
