import { NextRequest, NextResponse } from "next/server";
import { CognitoError, forgotPassword } from "@/lib/auth/cognito";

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

  if (!email) {
    return NextResponse.json({ error: "Email is required" }, { status: 400 });
  }

  try {
    await forgotPassword(email);
  } catch (error) {
    // Respond identically for unknown accounts so this endpoint cannot be
    // used to enumerate registered emails.
    if (!(error instanceof CognitoError) || error.code !== "UserNotFoundException") {
      console.error("Forgot-password request failed:", error);
    }
  }

  return NextResponse.json({ success: true });
}
