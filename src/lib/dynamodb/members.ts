import {
  BatchGetCommand,
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { dynamodb, tableName } from "@/lib/dynamodb/client";
import { getOrganization } from "@/lib/dynamodb/organizations";
import type { RegisteredMember } from "@/lib/members";
import {
  memberItemKey,
  usernameFromMemberKey,
} from "@/store/dynamodb-keys";
import { type Member } from "@/store/member-item";

export type { Member };

export type MemberDetails = {
  email: string;
  fullName: string;
  studentId: string;
  programYear: string;
  department: string;
};

export type RegisterMemberResult =
  | { status: "created" }
  | { status: "exists" };

export type UpdateMemberOrganizationResult =
  | { status: "updated" }
  | { status: "member-not-found" }
  | { status: "invalid-organization" };

const MAX_REGISTRATION_ATTEMPTS = 3;

// Result of the landing-page capacity scan is cached briefly so a burst of page
// loads (or Next re-rendering) does not fire a full-table Scan per request. The
// table has no member-only index, so counting requires scanning MEMBER# items.
let memberCountCache: { value: number; expiresAt: number } | null = null;
const MEMBER_COUNT_TTL_MS = 60_000;

/**
 * Counts the member identity items (PK begins with "MEMBER#") in the table.
 * Uses Select: "COUNT" so only the tallies cross the wire, and caches the total
 * for a short TTL. Callers that must not fail a page render should guard this
 * in a try/catch — a scan can throw on throttling or missing table config.
 */
export async function countMemberItems(): Promise<number> {
  if (memberCountCache && memberCountCache.expiresAt > Date.now()) {
    return memberCountCache.value;
  }

  let total = 0;
  let ExclusiveStartKey: Record<string, unknown> | undefined;

  do {
    const result = await dynamodb.send(
      new ScanCommand({
        TableName: tableName(),
        Select: "COUNT",
        FilterExpression: "begins_with(#pk, :prefix)",
        ExpressionAttributeNames: { "#pk": "PK" },
        ExpressionAttributeValues: { ":prefix": "MEMBER#" },
        ExclusiveStartKey,
      }),
    );

    total += result.Count ?? 0;
    ExclusiveStartKey = result.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  memberCountCache = { value: total, expiresAt: Date.now() + MEMBER_COUNT_TTL_MS };
  return total;
}

/**
 * Creates the DynamoDB member item keyed by the Cognito username (email). The
 * registration is idempotent: an existing member for the same account returns
 * { status: "exists" } instead of being overwritten.
 */
export async function registerMember(
  details: MemberDetails,
): Promise<RegisterMemberResult> {
  const username = details.email.trim().toLocaleLowerCase("en-US");
  const key = memberItemKey(username);

  for (let attempt = 0; attempt < MAX_REGISTRATION_ATTEMPTS; attempt += 1) {
    const existingMember = await getMember(username);

    if (existingMember) {
      return { status: "exists" };
    }

    const memberPut = {
      TableName: tableName(),
      Item: {
        PK: key,
        SK: key,
        email: username,
        full_name: details.fullName,
        student_id: details.studentId,
        course: details.programYear,
        department: details.department,
        current_organization: "",
        registration_version: 1,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    };

    try {
      await dynamodb.send(
        new TransactWriteCommand({
          TransactItems: [{ Put: memberPut }],
        }),
      );

      return { status: "created" };
    } catch (error: unknown) {
      if (isTransactionCanceled(error)) {
        const memberNow = await getMember(username);
        if (memberNow) {
          return { status: "exists" };
        }

        if (attempt + 1 < MAX_REGISTRATION_ATTEMPTS) {
          continue;
        }
      }

      throw error;
    }
  }

  throw new Error(
    `Could not register account ${username} after concurrent updates`,
  );
}

export async function getMember(username: string): Promise<Member | null> {
  const trimmed = username.trim();
  if (!trimmed) {
    return null;
  }

  const member = await getMemberByKey(memberItemKey(trimmed));
  if (member) {
    return member;
  }

  // Profiles completed before user names were normalised at the session
  // boundary can live under a mixed-case key. Fall back to the canonical
  // lower-cased one so those accounts still get their ticket.
  const lowered = trimmed.toLocaleLowerCase("en-US");
  if (lowered === trimmed) {
    return null;
  }

  return getMemberByKey(memberItemKey(lowered));
}

/**
 * Sets the organization a member currently represents ("" clears it). The
 * organization must exist in the registry.
 */
export async function updateMemberCurrentOrganization(
  username: string,
  organizationId: string,
): Promise<UpdateMemberOrganizationResult> {
  const trimmed = username.trim();
  if (!trimmed) {
    return { status: "member-not-found" };
  }

  const organization = organizationId.trim();
  if (organization && !(await getOrganization(organization))) {
    return { status: "invalid-organization" };
  }

  const key = memberItemKey(trimmed);

  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: { PK: key, SK: key },
        UpdateExpression: "SET current_organization = :organization",
        ExpressionAttributeValues: {
          ":organization": organization,
        },
        ConditionExpression: "attribute_exists(PK)",
      }),
    );

    return { status: "updated" };
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name: string }).name === "ConditionalCheckFailedException"
    ) {
      return { status: "member-not-found" };
    }

    throw error;
  }
}

/**
 * Reads every member identity item. Uses the same partition-key filter as
 * countMemberItems, so the admin list and the landing-page tally always describe
 * the same population, and pages through LastEvaluatedKey until the scan is
 * exhausted. Attendance rows carry "MEMBER#" only in their sort key, so the
 * filter alone cannot pick them up.
 *
 * The projection covers three columns, so the result is a RegisteredMember view
 * rather than a Member: the unprojected attributes would arrive as the same empty
 * string that an unassigned course or department legitimately has.
 */
export async function listMembers(): Promise<RegisteredMember[]> {
  const members: RegisteredMember[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;

  do {
    const result = await dynamodb.send(
      new ScanCommand({
        TableName: tableName(),
        FilterExpression: "begins_with(#pk, :prefix)",
        ExpressionAttributeNames: { "#pk": "PK" },
        ExpressionAttributeValues: { ":prefix": "MEMBER#" },
        ProjectionExpression: "PK, SK, full_name, student_id, email",
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );

    for (const item of result.Items ?? []) {
      const member = memberFromRecord(item as Record<string, unknown>);
      if (!member) {
        continue;
      }

      const { full_name, student_id, email } = member;
      members.push({ full_name, student_id, email });
    }

    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);

  return members;
}

/**
 * Reads every member item with the attributes the roster CSV needs: the three
 * list columns plus program year, department and the stored organization
 * reference. Same filter and paging as listMembers, so the export always
 * describes the same population as the count shown on the roster page.
 */
export async function listMemberDetails(): Promise<Member[]> {
  const members: Member[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;

  do {
    const result = await dynamodb.send(
      new ScanCommand({
        TableName: tableName(),
        FilterExpression: "begins_with(#pk, :prefix)",
        ExpressionAttributeNames: { "#pk": "PK" },
        ExpressionAttributeValues: { ":prefix": "MEMBER#" },
        ProjectionExpression:
          "PK, SK, full_name, student_id, email, course, department, current_organization",
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );

    for (const item of result.Items ?? []) {
      const member = memberFromRecord(item as Record<string, unknown>);
      if (member) {
        members.push(member);
      }
    }

    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);

  return members;
}

export async function getMembers(
  memberKeys: string[],
): Promise<Map<string, Member>> {
  const members = new Map<string, Member>();
  const uniqueKeys = Array.from(
    new Set(
      memberKeys
        .map((key) => key.trim())
        .filter(Boolean)
        .map((key) => memberItemKey(key)),
    ),
  );

  if (uniqueKeys.length === 0) {
    return members;
  }

  const name = tableName();

  for (let offset = 0; offset < uniqueKeys.length; offset += 100) {
    let keysToFetch = uniqueKeys.slice(offset, offset + 100).map((key) => ({
      PK: key,
      SK: key,
    }));

    while (keysToFetch.length > 0) {
      const result = await dynamodb.send(
        new BatchGetCommand({
          RequestItems: {
            [name]: {
              Keys: keysToFetch,
            },
          },
        }),
      );

      for (const item of result.Responses?.[name] ?? []) {
        const member = memberFromRecord(item as Record<string, unknown>);
        if (member) {
          members.set(member.PK, member);
        }
      }

      keysToFetch = (result.UnprocessedKeys?.[name]?.Keys ?? []) as {
        PK: string;
        SK: string;
      }[];
    }
  }

  return members;
}

async function getMemberByKey(key: string): Promise<Member | null> {
  const result = await dynamodb.send(
    new GetCommand({
      TableName: tableName(),
      Key: {
        PK: key,
        SK: key,
      },
    }),
  );

  return result.Item
    ? memberFromRecord(result.Item as Record<string, unknown>)
    : null;
}

function memberFromRecord(item: Record<string, unknown>): Member | null {
  const pk = typeof item.PK === "string" ? item.PK : "";
  const sk = typeof item.SK === "string" && item.SK ? item.SK : pk;
  if (!pk) {
    return null;
  }

  const email =
    typeof item.email === "string" && item.email
      ? item.email
      : usernameFromMemberKey(pk);

  return {
    PK: pk,
    SK: sk,
    email,
    full_name: typeof item.full_name === "string" ? item.full_name : "",
    student_id: typeof item.student_id === "string" ? item.student_id : "",
    course: typeof item.course === "string" ? item.course : "",
    department: typeof item.department === "string" ? item.department : "",
    current_organization:
      typeof item.current_organization === "string"
        ? item.current_organization
        : "",
    registration_version:
      typeof item.registration_version === "number" &&
      Number.isInteger(item.registration_version) &&
      item.registration_version > 0
        ? item.registration_version
        : 0,
  };
}

function isTransactionCanceled(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: string }).name === "TransactionCanceledException"
  );
}
