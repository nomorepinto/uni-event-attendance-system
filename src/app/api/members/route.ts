import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth/session";
import { listMembers } from "@/lib/dynamodb/members";

export const dynamic = "force-dynamic";

export async function GET() {
  const unauthorized = await requireAdminApi();
  if (unauthorized) {
    return unauthorized;
  }

  try {
    if (!process.env.DYNAMODB_TABLE_NAME) {
      console.error("DYNAMODB_TABLE_NAME environment variable is not defined");
      return NextResponse.json(
        { error: "Server configuration error: missing table configuration" },
        { status: 500 },
      );
    }

    const members = await listMembers();
    return NextResponse.json(
      { count: members.length, members },
      { headers: { "Cache-Control": "no-store" }, status: 200 },
    );
  } catch (error) {
    console.error("Error listing members:", error);
    return NextResponse.json(
      { error: "Failed to load members" },
      { status: 500 },
    );
  }
}
