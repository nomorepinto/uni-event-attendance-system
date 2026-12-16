import { NextRequest, NextResponse } from "next/server";
import { requireOrganizationScope } from "@/lib/auth/session";
import { checkIn, recordLeave } from "@/lib/dynamodb/attendance";
import { getEvent } from "@/lib/dynamodb/events";
import { formatAttendanceClockTime } from "@/lib/scan-time";
import { organizationItemKey } from "@/store/dynamodb-keys";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = await requireOrganizationScope();
  if ("unauthorized" in guard) {
    return guard.unauthorized;
  }

  try {
    const body = await request.json();
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    // The QR payload is now the member's Cognito username (their email).
    const memberId =
      typeof body.member_id === "string" ? body.member_id.trim() : "";
    const mode = body.mode === "leave" ? "leave" : "enter";
    const scannedAt =
      typeof body.scannedAt === "string" ? body.scannedAt : undefined;
    const leftAt = typeof body.leftAt === "string" ? body.leftAt : undefined;
    const timestamp =
      typeof body.timestamp === "number" ? body.timestamp : undefined;

    if (!eventId || !memberId) {
      return NextResponse.json(
        { error: "Missing required fields: eventId and member_id" },
        { status: 400 },
      );
    }

    if (!process.env.DYNAMODB_TABLE_NAME) {
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    // Organization accounts may only check members into their own events.
    if (guard.scope.role === "organization") {
      const event = await getEvent(eventId);

      if (!event || event.GSI3SK !== organizationItemKey(guard.scope.organizationId)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    if (mode === "leave") {
      const leaveResult = await recordLeave(eventId, memberId, leftAt);

      if (leaveResult.status === "not-checked-in") {
        return NextResponse.json(
          { error: "Not checked in to this event" },
          { status: 404 },
        );
      }

      return NextResponse.json({ success: true }, { status: 200 });
    }

    const result = await checkIn(eventId, memberId, {
      scannedAt: scannedAt ?? formatAttendanceClockTime(),
      timestamp: timestamp ?? Date.now(),
    });

    if (result.status === "already-checked-in") {
      return NextResponse.json(
        { error: "Already checked in to this event" },
        { status: 409 },
      );
    }

    if (result.status === "member-not-found") {
      return NextResponse.json(
        { error: "Member not registered in the system" },
        { status: 404 },
      );
    }

    // Rescan after the member changed organizations: the attendee row now
    // carries the new organization, so report it instead of a plain success.
    return NextResponse.json(
      {
        success: true,
        ...(result.status === "organization-updated"
          ? { organizationUpdated: true }
          : {}),
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error in POST /api/checkin:", error);
    return NextResponse.json(
      { error: "Failed to record check-in" },
      { status: 500 },
    );
  }
}
