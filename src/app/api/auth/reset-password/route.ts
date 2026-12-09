import { NextRequest, NextResponse } from "next/server";
import {
  CognitoError,
  cognitoErrorMessage,
  confirmForgotPassword,
} from "@/lib/auth/cognito";
import {
  enqueueConfirmForgotPassword,
  shouldQueue,
} from "@/lib/auth/cognito-queue";
import { isPasswordStrong, PASSWORD_MIN_LENGTH } from "@/lib/member-registration";

export const dynamic = "force-dynamic";

function readString(body: unknown, key: string): string {
  return typeof body === "object" &&
    body !== null &&
    key in body &&
    typeof (body as Record<string, unknown>)[key] === "string"
    ? String((body as Record<string, unknown>)[key])
    : "";
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const email = readString(body, "email").trim().toLocaleLowerCase("en-US");
  const code = readString(body, "code").trim();
  const newPassword = readString(body, "newPassword");

  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }

  if (!code) {
    return NextResponse.json(
      { error: "Enter the 6-digit confirmation code" },
      { status: 400 },
    );
  }

  if (!isPasswordStrong(newPassword)) {
    return NextResponse.json(
      {
        error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters and include upper case, lower case, a number, and a special character.`,
      },
      { status: 400 },
    );
  }

  // Buffered only when confirmForgotPassword is explicitly listed in
  // COGNITO_SQS_ACTIONS (off by default, so wrong/expired codes still report
  // live). A failed queue write falls back to the direct call.
  if (shouldQueue("confirmForgotPassword")) {
    try {
      await enqueueConfirmForgotPassword({ email, code, newPassword });
      return NextResponse.json({ success: true, queued: true });
    } catch (error) {
      console.error(
        "Queueing password reset failed; falling back to direct call:",
        error,
      );
    }
  }

  try {
    await confirmForgotPassword({ email, code, newPassword });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Reset-password failed:", error);
    const errorCode = error instanceof CognitoError ? error.code : "Generic";
    return NextResponse.json(
      { error: cognitoErrorMessage(errorCode), code: errorCode },
      { status: 400 },
    );
  }
}
