import type { Member } from "@/store/member-item";

/**
 * A row of the registered-member list. /api/members projects only these
 * columns from the Member item, so the list type carries nothing else.
 */
export type RegisteredMember = Pick<
  Member,
  "full_name" | "student_id" | "email"
>;

export type RegisteredMembersPayload = {
  count: number;
  members: RegisteredMember[];
};

export const MEMBER_PAGE_SIZE = 25;

const INVALID_PAYLOAD_MESSAGE = "The server returned invalid member data.";

function isRegisteredMember(value: unknown): value is RegisteredMember {
  return (
    typeof value === "object" &&
    value !== null &&
    "full_name" in value &&
    typeof value.full_name === "string" &&
    "student_id" in value &&
    typeof value.student_id === "string" &&
    "email" in value &&
    typeof value.email === "string"
  );
}

/**
 * Validates the /api/members response at the client boundary. The reported
 * count has to agree with the rows, otherwise the table would paginate a
 * different list than the one it shows.
 */
export function parseRegisteredMembers(
  value: unknown,
): RegisteredMembersPayload {
  if (
    typeof value !== "object" ||
    value === null ||
    !("count" in value) ||
    !("members" in value)
  ) {
    throw new Error(INVALID_PAYLOAD_MESSAGE);
  }

  const count: unknown = value.count;
  const rows: unknown = value.members;

  if (!Array.isArray(rows)) {
    throw new Error(INVALID_PAYLOAD_MESSAGE);
  }

  const members = rows.flatMap((row): RegisteredMember[] =>
    isRegisteredMember(row) ? [row] : [],
  );

  if (
    members.length !== rows.length ||
    typeof count !== "number" ||
    !Number.isInteger(count) ||
    count < 0 ||
    count !== members.length
  ) {
    throw new Error(INVALID_PAYLOAD_MESSAGE);
  }

  return {
    count,
    members: members.map(({ full_name, student_id, email }) => ({
      full_name,
      student_id,
      email,
    })),
  };
}

export function memberPageCount(
  total: number,
  pageSize: number = MEMBER_PAGE_SIZE,
): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Keeps the current page valid when a reload shrinks the list. */
export function clampMemberPageIndex(
  pageIndex: number,
  pageCount: number,
): number {
  return Math.min(Math.max(pageIndex, 0), pageCount - 1);
}

export function sliceMemberPage<T>(
  rows: T[],
  pageIndex: number,
  pageSize: number = MEMBER_PAGE_SIZE,
): T[] {
  const page = clampMemberPageIndex(
    pageIndex,
    memberPageCount(rows.length, pageSize),
  );
  return rows.slice(page * pageSize, page * pageSize + pageSize);
}
