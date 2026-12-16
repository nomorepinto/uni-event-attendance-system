import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth/session";
import { listMemberDetails } from "@/lib/dynamodb/members";
import { listOrganizations } from "@/lib/dynamodb/organizations";
import { buildMembersCsv, type MemberExportRow } from "@/lib/member-export";
import { organizationIdFromKey } from "@/store/dynamodb-keys";

export const dynamic = "force-dynamic";

const EXPORT_FILENAME = "registered-members.csv";

/**
 * Admin roster export: every member item, including the columns the paginated
 * list hides (program year, department, organization), served as a CSV
 * attachment. The organization registry is resolved here rather than in the
 * client so the file stands on its own.
 */
export async function GET() {
  const forbidden = await requireAdminApi();
  if (forbidden) {
    return forbidden;
  }

  try {
    if (!process.env.DYNAMODB_TABLE_NAME) {
      console.error("DYNAMODB_TABLE_NAME environment variable is not defined");
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    const [members, organizations] = await Promise.all([
      listMemberDetails(),
      listOrganizations(),
    ]);
    const organizationLabels = new Map(
      organizations.map((organization) => [organization.value, organization.label]),
    );

    const rows = members
      .map((member): MemberExportRow => {
        const organizationId = organizationIdFromKey(member.current_organization);
        return {
          full_name: member.full_name,
          student_id: member.student_id,
          email: member.email,
          course: member.course,
          department: member.department,
          // An id the registry no longer knows about is still exported as
          // stored, so a deleted organization cannot silently blank a row.
          organization: organizationId
            ? organizationLabels.get(organizationId) ?? member.current_organization
            : "",
        };
      })
      .sort(
        (left, right) =>
          left.full_name.localeCompare(right.full_name) ||
          left.email.localeCompare(right.email),
      );

    return new NextResponse(buildMembersCsv(rows), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${EXPORT_FILENAME}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Error exporting members CSV:", error);
    return NextResponse.json(
      { error: "Failed to export members" },
      { status: 500 },
    );
  }
}
