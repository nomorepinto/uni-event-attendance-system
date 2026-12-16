import { MAX_STUDENT_NUMBER_LENGTH } from "./students.ts";

export type MemberRegistrationInput = {
  email: string;
  fullName: string;
  studentId: string;
  programYear: string;
  department: string;
};

export type MemberRegistrationInputResult =
  | { ok: true; value: MemberRegistrationInput }
  | {
      ok: false;
      reason:
        | "invalid"
        | "student-number-too-long"
        | "invalid-email"
        | "non-mapua-email";
    };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Only institutional Mapúa addresses may register: @mapua.edu.ph or the student
// variant @mymail.mapua.edu.ph.
const MAPUA_EMAIL_PATTERN = /@(mymail\.)?mapua\.edu\.ph$/;

// Capacity guard: once the table holds more than this many member items, the
// landing page surfaces a warning each time someone opens/uses the register
// form. Compared with a strict `>` (i.e. triggers at limit + 1). Read from the
// MEMBER_LIMIT env var; 0, unset or invalid means no member limit.
function readMemberLimit(): number {
  const parsed = Number.parseInt(process.env.MEMBER_LIMIT?.trim() ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export const REGISTRATION_MEMBER_LIMIT = readMemberLimit();

export type MemberRegistrationParseOptions = {
  /**
   * Whether to apply the Mapúa-domain rule. It is a sign-up policy: it only
   * makes sense while the attendee is typing the address. When the email comes
   * from an existing session (profile completion / re-registration) it is
   * authoritative and unchangeable, so enforcing it there leaves accounts
   * created before the rule unable to save their details, reported as a
   * generic "complete all required fields" error. Defaults to true.
   */
  enforceMapuaDomain?: boolean;
};

/**
 * Parses and normalizes the attendee registration profile. Email and password
 * are handled by the Cognito sign-up call; the remaining fields are persisted
 * to DynamoDB. The email doubles as the Cognito username and the member key.
 */
export function parseMemberRegistrationInput(
  input: unknown,
  { enforceMapuaDomain = true }: MemberRegistrationParseOptions = {},
): MemberRegistrationInputResult {
  if (typeof input !== "object" || input === null) {
    return { ok: false, reason: "invalid" };
  }

  const record = input as Record<string, unknown>;
  const email =
    typeof record.email === "string"
      ? record.email.trim().toLocaleLowerCase("en-US")
      : "";
  const fullName =
    typeof record.full_name === "string" ? record.full_name.trim() : "";
  const studentId =
    typeof record.student_id === "string" ? record.student_id.trim() : "";
  const programYear =
    typeof record.program_year === "string"
      ? record.program_year.trim()
      : (typeof record.course === "string" ? record.course.trim() : "");
  const department =
    typeof record.department === "string" ? record.department.trim() : "";

  if (!email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, reason: "invalid-email" };
  }

  if (enforceMapuaDomain && !MAPUA_EMAIL_PATTERN.test(email)) {
    return { ok: false, reason: "non-mapua-email" };
  }

  if (studentId.length > MAX_STUDENT_NUMBER_LENGTH) {
    return { ok: false, reason: "student-number-too-long" };
  }

  if (!fullName || !studentId || !programYear) {
    return { ok: false, reason: "invalid" };
  }

  return {
    ok: true,
    value: { email, fullName, studentId, programYear, department },
  };
}

export type OrganizerRegistrationInput = {
  email: string;
};

export type OrganizerRegistrationInputResult =
  | { ok: true; value: OrganizerRegistrationInput }
  | { ok: false; reason: "invalid" | "invalid-email" };

/**
 * Parses the event-organizer registration. Unlike an attendee, an organizer only
 * needs a Cognito account, so just the email is collected here — any valid
 * address is accepted (no Mapúa-domain rule, no student profile fields). The
 * password is validated separately by the caller.
 */
export function parseOrganizerRegistrationInput(
  input: unknown,
): OrganizerRegistrationInputResult {
  if (typeof input !== "object" || input === null) {
    return { ok: false, reason: "invalid" };
  }

  const record = input as Record<string, unknown>;
  const email =
    typeof record.email === "string"
      ? record.email.trim().toLocaleLowerCase("en-US")
      : "";

  if (!email) {
    return { ok: false, reason: "invalid" };
  }

  if (!EMAIL_PATTERN.test(email)) {
    return { ok: false, reason: "invalid-email" };
  }

  return { ok: true, value: { email } };
}

export const PASSWORD_MIN_LENGTH = 8;

export type PasswordRule = { label: string; met: boolean };

/**
 * Standard Amazon Cognito password policy: at least 8 characters and, by
 * default, a mix of uppercase, lowercase, numeric, and non-alphanumeric
 * characters. Used to drive the live checklist in the register modal.
 */
export function passwordRules(password: string): PasswordRule[] {
  return [
    { label: `At least ${PASSWORD_MIN_LENGTH} characters`, met: password.length >= PASSWORD_MIN_LENGTH },
    { label: "One uppercase letter", met: /[A-Z]/.test(password) },
    { label: "One lowercase letter", met: /[a-z]/.test(password) },
    { label: "One number", met: /[0-9]/.test(password) },
    { label: "One special character", met: /[^A-Za-z0-9]/.test(password) },
  ];
}

export function isPasswordStrong(password: string): boolean {
  return passwordRules(password).every((rule) => rule.met);
}
