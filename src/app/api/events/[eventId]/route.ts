import { NextRequest, NextResponse } from "next/server";
import { requireOrganizationScope } from "@/lib/auth/session";
import { deleteEvent, getEvent } from "@/lib/dynamodb/events";
import { organizationItemKey } from "@/store/dynamodb-keys";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const guard = await requireOrganizationScope();
  if ("unauthorized" in guard) {
    return guard.unauthorized;
  }

  try {
    const { eventId } = await params;

    if (!eventId) {
      return NextResponse.json(
        { error: "Missing eventId parameter" },
        { status: 400 },
      );
    }

    if (!process.env.DYNAMODB_TABLE_NAME) {
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    // Organization accounts may only delete events that belong to them.
    if (guard.scope.role === "organization") {
      const event = await getEvent(eventId);

      if (!event || event.GSI3SK !== organizationItemKey(guard.scope.organizationId)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    await deleteEvent(eventId);

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Error in DELETE /api/events/[eventId]:", error);
    return NextResponse.json(
      { error: "Failed to delete event" },
      { status: 500 },
    );
  }
}
