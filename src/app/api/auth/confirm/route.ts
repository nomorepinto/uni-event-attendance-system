import { NextRequest, NextResponse } from "next/server";
import {
  CognitoError,
  cognitoErrorMessage,
  confirmSignUp,
  resendConfirmationCode,
} from "@/lib/auth/cognito";
import {
  enqueueConfirmSignUp,
  enqueueResendConfirmation,
  shouldQueue,
} from "@/lib/auth/cognito-queue";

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

  // Resend is fire-and-forget safe ("a new code was sent"), so it can be
  // buffered. Confirm-with-code stays synchronous by default because the user
  // must learn immediately whether the code was valid; it is only queued when
  // confirmSignUp is explicitly listed in COGNITO_SQS_ACTIONS. Either way a
  // failed queue write falls back to the direct call below.
  if (resend && shouldQueue("resendConfirmation")) {
    try {
      await enqueueResendConfirmation(email);
      return NextResponse.json({ success: true });
    } catch (error) {
      console.error("Queueing resend failed; falling back to direct call:", error);
    }
  }

  if (!resend && shouldQueue("confirmSignUp")) {
    try {
      await enqueueConfirmSignUp(email, code);
      return NextResponse.json({ success: true, queued: true });
    } catch (error) {
      console.error("Queueing confirm failed; falling back to direct call:", error);
    }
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
