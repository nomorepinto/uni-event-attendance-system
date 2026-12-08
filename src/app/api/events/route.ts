import { NextRequest, NextResponse } from "next/server";
import { requireOrganizationScope } from "@/lib/auth/session";
import { createEvent, getEvents } from "@/lib/dynamodb/events";
import { getOrganization } from "@/lib/dynamodb/organizations";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await requireOrganizationScope();
  if ("unauthorized" in guard) {
    return guard.unauthorized;
  }

  try {
    if (!process.env.DYNAMODB_TABLE_NAME) {
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    // Organization accounts only ever see their own events; super-admins may
    // filter by any organization or view all of them.
    const organization =
      guard.scope.role === "organization"
        ? guard.scope.organizationId
        : request.nextUrl.searchParams.get("organization")?.trim() ?? "";

    if (organization && !(await getOrganization(organization))) {
      return NextResponse.json(
        { error: "Invalid organization" },
        { status: 400 },
      );
    }

    const events = await getEvents(organization || undefined);
    return NextResponse.json(
      { events },
      { headers: { "Cache-Control": "no-store" }, status: 200 },
    );
  } catch (error) {
    console.error("Error in GET /api/events:", error);
    return NextResponse.json(
      { error: "Failed to load events" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireOrganizationScope();
  if ("unauthorized" in guard) {
    return guard.unauthorized;
  }

  try {
    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description =
      typeof body.description === "string" ? body.description.trim() : "";
    const organization =
      typeof body.organization === "string" ? body.organization.trim() : "";

    if (
      guard.scope.role === "organization" &&
      guard.scope.organizationId &&
      organization !== guard.scope.organizationId
    ) {
      return NextResponse.json(
        { error: "Your account can only create events for its own organization" },
        { status: 403 },
      );
    }

    if (!name || !description || !organization) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    if (!(await getOrganization(organization))) {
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

    const event = await createEvent(name, description, organization);

    return NextResponse.json({ success: true, event }, { status: 201 });
  } catch (error) {
    console.error("Error in POST /api/events:", error);
    return NextResponse.json(
      { error: "Failed to create event" },
      { status: 500 },
    );
  }
}
