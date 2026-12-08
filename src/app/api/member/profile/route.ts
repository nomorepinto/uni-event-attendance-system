import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { upsertMemberProfile } from "@/lib/dynamodb/members";
import { parseMemberRegistrationInput } from "@/lib/member-registration";
import { MAX_STUDENT_NUMBER_LENGTH } from "@/lib/students";

export const dynamic = "force-dynamic";

/**
 * Completes the DynamoDB profile for the signed-in account (used when a
 * Cognito user exists but has no member item yet). Only writes the caller's
 * own item; password/email fields are ignored.
 */
export async function POST(request: NextRequest) {
  const session = await getSession();

  if (session.status !== "authenticated") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  // The account email is authoritative from the session, not the request.
  const parsed = parseMemberRegistrationInput({
    ...(typeof body === "object" && body !== null ? body : {}),
    email: session.username,
  });

  if (!parsed.ok) {
    return NextResponse.json(
      {
        error:
          parsed.reason === "student-number-too-long"
            ? `Student number cannot exceed ${MAX_STUDENT_NUMBER_LENGTH} characters`
            : parsed.reason === "invalid-email"
              ? "Enter a valid email address."
              : "Please complete all required fields.",
      },
      { status: 400 },
    );
  }

  if (!process.env.DYNAMODB_TABLE_NAME) {
    return NextResponse.json(
      { error: "Server configuration error: missing table configuration" },
      { status: 500 },
    );
  }

  const { fullName, studentId, programYear, department } = parsed.value;

  try {
    await upsertMemberProfile(session.username, {
      email: session.username,
      fullName,
      studentId,
      programYear,
      department,
    });

    return NextResponse.json({ success: true }, { status: 201 });
  } catch (error) {
    console.error("Error completing member profile:", error);
    return NextResponse.json(
      { error: "Failed to save your profile. Please try again." },
      { status: 500 },
    );
  }
}
