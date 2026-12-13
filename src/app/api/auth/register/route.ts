import { NextRequest, NextResponse } from "next/server";
import {
  CognitoError,
  cognitoErrorMessage,
  signUpAttendee,
} from "@/lib/auth/cognito";
import { registerMember } from "@/lib/dynamodb/members";
import {
  isPasswordStrong,
  parseMemberRegistrationInput,
  parseOrganizerRegistrationInput,
} from "@/lib/member-registration";
import { MAX_STUDENT_NUMBER_LENGTH } from "@/lib/students";

export const dynamic = "force-dynamic";

function readPassword(body: unknown): string {
  return typeof body === "object" && body !== null && "password" in body
    ? String((body as { password: unknown }).password ?? "")
    : "";
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const accountType =
    typeof body === "object" && body !== null && "accountType" in body
      ? String((body as { accountType: unknown }).accountType ?? "")
      : "";
  const password = readPassword(body);

  // Event organizers are provisioned as a bare Cognito account — no student
  // profile is written to DynamoDB, and any valid email is accepted (org
  // addresses are usually not Mapúa domains). Admin access is granted later by a
  // super-admin on /accounts, so the client shows a next-steps guide instead of
  // logging the account in.
  if (accountType === "organizer") {
    const organizer = parseOrganizerRegistrationInput(body);

    if (!organizer.ok) {
      return NextResponse.json(
        organizer.reason === "invalid-email"
          ? { error: "Enter a valid email address." }
          : { error: "Please complete all required fields." },
        { status: 400 },
      );
    }

    if (!isPasswordStrong(password)) {
      return NextResponse.json(
        {
          error:
            "Password must be at least 8 characters and include upper case, lower case, a number, and a special character.",
        },
        { status: 400 },
      );
    }

    try {
      await signUpAttendee({
        email: organizer.value.email,
        password,
        fullName: organizer.value.email,
      });

      return NextResponse.json(
        {
          success: true,
          accountType: "organizer",
          needsConfirmation: false,
          email: organizer.value.email,
        },
        { status: 201 },
      );
    } catch (error) {
      console.error("Organizer registration failed:", error);
      const code = error instanceof CognitoError ? error.code : "Generic";
      return NextResponse.json(
        { error: cognitoErrorMessage(code), code },
        { status: code === "UsernameExistsException" ? 409 : 400 },
      );
    }
  }

  const parsed = parseMemberRegistrationInput(body);

  if (!parsed.ok) {
    if (parsed.reason === "student-number-too-long") {
      return NextResponse.json(
        {
          error: `Student number cannot exceed ${MAX_STUDENT_NUMBER_LENGTH} characters`,
        },
        { status: 400 },
      );
    }

    if (parsed.reason === "invalid-email") {
      return NextResponse.json(
        { error: "Enter a valid email address." },
        { status: 400 },
      );
    }

    if (parsed.reason === "non-mapua-email") {
      return NextResponse.json(
        {
          error:
            "Please register with your Mapúa email (@mymail.mapua.edu.ph or @mapua.edu.ph).",
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { error: "Please complete all required fields." },
      { status: 400 },
    );
  }

  const { email, fullName, studentId, programYear, department } = parsed.value;

  if (!isPasswordStrong(password)) {
    return NextResponse.json(
      {
        error:
          "Password must be at least 8 characters and include upper case, lower case, a number, and a special character.",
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

  // Sign-up no longer sends an email (accounts are created confirmed through
  // the admin API), so it is not rate-limited by Cognito's sandbox email cap
  // and does not need the SQS buffer. The member profile is written first, then
  // the Cognito account is created; a pre-existing account is repaired below.
  try {
    const result = await signUpAttendee({ email, password, fullName });

    // Persist the profile keyed by the Cognito username (email). Idempotent:
    // a pre-existing item for the same account is left untouched.
    await registerMember({
      email,
      fullName,
      studentId,
      programYear,
      department,
    });

    return NextResponse.json(
      { success: true, needsConfirmation: result.confirmationNeeded, email },
      { status: 201 },
    );
  } catch (error) {
    console.error("Registration failed:", error);
    const code = error instanceof CognitoError ? error.code : "Generic";

    // The Cognito account exists but its member item may not: a sign-up whose
    // DynamoDB write failed, or an account created outside this form. Without
    // the item the owner logs in straight to "complete your profile", and
    // re-registering is impossible because sign-up 409s first. Attach the
    // profile here — registerMember is idempotent and never overwrites the
    // item of an account that already has one.
    if (code === "UsernameExistsException") {
      try {
        await registerMember({
          email,
          fullName,
          studentId,
          programYear,
          department,
        });
      } catch (repairError) {
        console.error("Could not attach profile to existing account:", repairError);
      }
    }

    return NextResponse.json(
      { error: cognitoErrorMessage(code), code },
      { status: code === "UsernameExistsException" ? 409 : 400 },
    );
  }
}
