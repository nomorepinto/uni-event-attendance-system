import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  requireSuperAdminApi,
} from "@/lib/auth/session";
import {
  CognitoError,
  cognitoErrorMessage,
  verifyAdminAccount,
} from "@/lib/auth/cognito";
import {
  MAX_ORGANIZATION_CSV_BYTES,
  OrganizationCsvError,
  parseOrganizationCsv,
} from "@/lib/organization-csv";
import {
  assignOrganizationAccount,
  deleteOrganization,
  listOrganizations,
  OrganizationImportError,
  renameOrganization,
  upsertOrganizations,
} from "@/lib/dynamodb/organizations";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const organizations = await listOrganizations();

    // The assigned account email is registry-administration data: only
    // super-admins receive it. Everyone else gets the plain selector list.
    const session = await getSession();
    const isSuperAdmin =
      session.status === "authenticated" && session.role === "super-admin";
    const payload = isSuperAdmin
      ? organizations
      : organizations.map(({ label, value }) => ({ label, value }));

    return NextResponse.json(
      { organizations: payload },
      { headers: { "Cache-Control": "no-store" }, status: 200 },
    );
  } catch (error) {
    console.error("Error listing organizations:", error);
    return NextResponse.json(
      { error: "Failed to load organizations" },
      { status: 500 },
    );
  }
}

/**
 * Super-admin only: edit an organization's details. Accepts an optional `name`
 * (renames in place; the UUID is immutable) and an optional `assigned_email`
 * (links/clears the Cognito admin account the organization is locked to). The
 * account must exist and belong to the admin group.
 */
export async function PATCH(request: NextRequest) {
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
  const organizationId =
    typeof record.organization_id === "string"
      ? record.organization_id.trim()
      : "";
  const organizationName =
    typeof record.name === "string" ? record.name.trim() : undefined;
  const assignedEmail =
    typeof record.assigned_email === "string"
      ? record.assigned_email.trim().toLocaleLowerCase("en-US")
      : "";

  if (!organizationId) {
    return NextResponse.json(
      { error: "Missing organization_id" },
      { status: 400 },
    );
  }

  if (organizationName !== undefined) {
    if (!organizationName) {
      return NextResponse.json(
        { error: "Organization name is required" },
        { status: 400 },
      );
    }
    if (organizationName.length > 200) {
      return NextResponse.json(
        { error: "Organization name must be 200 characters or fewer" },
        { status: 400 },
      );
    }
  }

  if (!process.env.DYNAMODB_TABLE_NAME) {
    return NextResponse.json(
      { error: "Server configuration error: missing table configuration" },
      { status: 500 },
    );
  }

  try {
    if (organizationName !== undefined) {
      const rename = await renameOrganization(organizationId, organizationName);
      if (rename.status === "not-found") {
        return NextResponse.json(
          { error: "Organization is not in the registry" },
          { status: 404 },
        );
      }
      if (rename.status === "conflict") {
        return NextResponse.json(
          {
            error: `Another organization is already named "${rename.conflictLabel}".`,
          },
          { status: 409 },
        );
      }
    }

    if (assignedEmail) {
      await verifyAdminAccount(assignedEmail);
    }

    const result = await assignOrganizationAccount(
      organizationId,
      assignedEmail,
    );

    if (result.status === "not-found") {
      return NextResponse.json(
        { error: "Organization is not in the registry" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        ...(organizationName !== undefined ? { name: organizationName } : {}),
        assigned_email: assignedEmail,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof OrganizationImportError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error("Error updating organization:", error);
    const code = error instanceof CognitoError ? error.code : "Generic";
    return NextResponse.json(
      { error: cognitoErrorMessage(code), code },
      { status: 400 },
    );
  }
}

/**
 * Super-admin only: removes an organization from the registry. Blocked with a
 * 409 while the organization still owns events, so they can never be orphaned.
 */
export async function DELETE(request: NextRequest) {
  const forbidden = await requireSuperAdminApi();
  if (forbidden) {
    return forbidden;
  }

  const organizationId = request.nextUrl.searchParams
    .get("organization_id")
    ?.trim();

  if (!organizationId) {
    return NextResponse.json(
      { error: "Missing organization_id" },
      { status: 400 },
    );
  }

  try {
    const result = await deleteOrganization(organizationId);

    if (result.status === "not-found") {
      return NextResponse.json(
        { error: "Organization is not in the registry" },
        { status: 404 },
      );
    }
    if (result.status === "has-events") {
      return NextResponse.json(
        {
          error:
            "This organization still has events. Delete its events first.",
        },
        { status: 409 },
      );
    }

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Error deleting organization:", error);
    return NextResponse.json(
      { error: "Failed to delete organization" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const forbidden = await requireSuperAdminApi();
  if (forbidden) {
    return forbidden;
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const organizationName = formData.get("name");
    const organizationId = formData.get("organization_id");
    let csvText: string;

    if (file instanceof File) {
      const isCsv =
        file.name.toLocaleLowerCase("en-US").endsWith(".csv") ||
        file.type === "text/csv" ||
        file.type === "application/vnd.ms-excel";
      if (!isCsv) {
        return NextResponse.json(
          { error: "Only CSV files are supported" },
          { status: 400 },
        );
      }

      if (file.size === 0 || file.size > MAX_ORGANIZATION_CSV_BYTES) {
        return NextResponse.json(
          { error: "The CSV file must be between 1 byte and 1 MB" },
          { status: 400 },
        );
      }
      csvText = await file.text();
    } else if (typeof organizationName === "string") {
      csvText = [
        csvCell(organizationName),
        csvCell(typeof organizationId === "string" ? organizationId : ""),
      ].join(",");
    } else {
      return NextResponse.json(
        { error: "A CSV file or organization name is required" },
        { status: 400 },
      );
    }

    const rows = parseOrganizationCsv(csvText);
    const results = await upsertOrganizations(
      rows.map(
        ({ name, organizationId, organizationIdProvided, rowNumber }) => ({
          name,
          organizationId,
          organizationIdProvided,
          rowNumber,
        }),
      ),
    );
    const created = results.filter(
      (result) => result.status === "created",
    ).length;
    const updated = results.length - created;

    return NextResponse.json(
      {
        success: true,
        created,
        updated,
        total: results.length,
        results,
      },
      { status: 200 },
    );
  } catch (error) {
    if (
      error instanceof OrganizationCsvError ||
      error instanceof OrganizationImportError
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error("Error importing organizations:", error);
    return NextResponse.json(
      { error: "Failed to import organizations" },
      { status: 500 },
    );
  }
}

function csvCell(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}
