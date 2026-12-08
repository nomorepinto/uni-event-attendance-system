import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  requireOrganizationScope,
} from "@/lib/auth/session";
import {
  getMember,
  updateMemberCurrentOrganization,
} from "@/lib/dynamodb/members";

export const dynamic = "force-dynamic";

/** Scanner lookup: the QR payload is the member's Cognito username (email). */
export async function GET(request: NextRequest) {
  const guard = await requireOrganizationScope();
  if ("unauthorized" in guard) {
    return guard.unauthorized;
  }

  try {
    const memberId = request.nextUrl.searchParams.get("member_id")?.trim();

    if (!memberId) {
      return NextResponse.json(
        { error: "Invalid QR code: missing account email" },
        { status: 400 },
      );
    }

    if (!process.env.DYNAMODB_TABLE_NAME) {
      console.error("DYNAMODB_TABLE_NAME environment variable is not defined");
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    const member = await getMember(memberId);

    if (!member) {
      return NextResponse.json(
        { error: "Member not registered in the system", valid: false },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        valid: true,
        member,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error querying DynamoDB for member:", error);
    return NextResponse.json(
      { error: "Failed to connect to DynamoDB database" },
      { status: 500 },
    );
  }
}

function readOrganizationId(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("organization_id" in body)) {
    return null;
  }

  const raw = (body as { organization_id: unknown }).organization_id;

  if (typeof raw === "string") {
    return raw.trim();
  }

  // An explicit null clears the current organization.
  return raw === null ? "" : null;
}

/**
 * Attendees choose which organization they currently represent. Members may
 * only update their own item, so the username comes from the session.
 */
export async function PATCH(request: NextRequest) {
  const session = await getSession();

  if (session.status !== "authenticated") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body: unknown = await request.json();
    const organizationId = readOrganizationId(body);

    if (organizationId === null) {
      return NextResponse.json(
        { error: "Invalid organization" },
        { status: 400 },
      );
    }

    if (!process.env.DYNAMODB_TABLE_NAME) {
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    const result = await updateMemberCurrentOrganization(
      session.username,
      organizationId,
    );

    if (result.status === "member-not-found") {
      return NextResponse.json(
        { error: "Member not registered in the system" },
        { status: 404 },
      );
    }

    if (result.status === "invalid-organization") {
      return NextResponse.json(
        { error: "Organization is not in the registry" },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { success: true, current_organization: organizationId },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error updating member organization:", error);
    return NextResponse.json(
      { error: "Failed to update organization" },
      { status: 500 },
    );
  }
}
