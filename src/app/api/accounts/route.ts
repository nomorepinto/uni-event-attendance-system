import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdminApi } from "@/lib/auth/session";
import { getCognitoConfig } from "@/lib/auth/config";
import {
  addAccountToGroup,
  CognitoError,
  cognitoErrorMessage,
  listGroupEmails,
} from "@/lib/auth/cognito";
import { listOrganizations } from "@/lib/dynamodb/organizations";

export const dynamic = "force-dynamic";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AdminRow = {
  email: string;
  organizationId: string | null;
  organizationLabel: string | null;
};

/**
 * Super-admin only: lists every account holding admin or super-admin access,
 * keyed by email (the only identity this system trusts). Each admin is joined to
 * the organization it is bound to via the registry's assigned_email.
 */
export async function GET() {
  const forbidden = await requireSuperAdminApi();
  if (forbidden) {
    return forbidden;
  }

  const config = getCognitoConfig();

  try {
    const [adminEmails, superAdminEmails, organizations] = await Promise.all([
      listGroupEmails(config.adminGroup),
      listGroupEmails(config.superAdminGroup),
      listOrganizations(),
    ]);

    // One account backs at most one organization, so a lower-cased email maps to
    // a single org. Build the reverse index from the registry's assigned_email.
    const orgByEmail = new Map<string, { id: string; label: string }>();
    for (const organization of organizations) {
      const email = organization.assignedEmail?.toLocaleLowerCase("en-US");
      if (email) {
        orgByEmail.set(email, { id: organization.value, label: organization.label });
      }
    }

    const admins: AdminRow[] = adminEmails.map((email) => {
      const organization = orgByEmail.get(email);
      return {
        email,
        organizationId: organization?.id ?? null,
        organizationLabel: organization?.label ?? null,
      };
    });

    const superAdmins = superAdminEmails.map((email) => ({ email }));

    return NextResponse.json(
      { admins, superAdmins },
      { headers: { "Cache-Control": "no-store" }, status: 200 },
    );
  } catch (error) {
    console.error("Error listing admin accounts:", error);
    return NextResponse.json(
      { error: "Failed to load admin accounts" },
      { status: 500 },
    );
  }
}

/**
 * Super-admin only: grants an existing Cognito account membership of the admin
 * or super-admin group. The account must already exist (it is created through
 * attendee/organizer self-registration); a missing account surfaces as a 404.
 */
export async function POST(request: NextRequest) {
  const forbidden = await requireSuperAdminApi();
  if (forbidden) {
    return forbidden;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const email =
    typeof record.email === "string"
      ? record.email.trim().toLocaleLowerCase("en-US")
      : "";
  const role = record.role === "super-admin" ? "super-admin" : record.role === "admin" ? "admin" : "";

  if (!email || !EMAIL_PATTERN.test(email)) {
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 },
    );
  }

  if (!role) {
    return NextResponse.json(
      { error: "Choose admin or super-admin access to grant." },
      { status: 400 },
    );
  }

  const config = getCognitoConfig();
  const groupName =
    role === "super-admin" ? config.superAdminGroup : config.adminGroup;

  try {
    await addAccountToGroup(email, groupName);

    return NextResponse.json(
      { success: true, email, role },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error granting group membership:", error);
    const code = error instanceof CognitoError ? error.code : "Generic";
    return NextResponse.json(
      { error: cognitoErrorMessage(code), code },
      { status: code === "UserNotFoundException" ? 404 : 400 },
    );
  }
}
