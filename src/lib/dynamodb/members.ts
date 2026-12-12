import {
  BatchGetCommand,
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { dynamodb, tableName } from "@/lib/dynamodb/client";
import { getOrganization } from "@/lib/dynamodb/organizations";
import { planMemberRegistration } from "@/lib/member-registration";
import type { RegisteredMember } from "@/lib/members";
import {
  memberItemKey,
  studentIdFromMemberKey,
} from "@/store/dynamodb-keys";
import { type Member } from "@/store/member-item";

export type { Member };

// The registration form collects no email, so the write type leaves it out;
// email is populated on existing items by out-of-band imports.
export type MemberDetails = Omit<
  Member,
  "PK" | "SK" | "email" | "registration_version"
>;

export type RegisterMemberResult =
  | { status: "created" }
  | { status: "exists" };

const MAX_REGISTRATION_ATTEMPTS = 3;

export async function registerMember(
  details: MemberDetails,
  organizationId: string,
): Promise<RegisterMemberResult> {
  const studentId = details.student_id.trim();
  const key = memberItemKey(studentId);
  const selectedOrganizationId = organizationId.trim();

  for (let attempt = 0; attempt < MAX_REGISTRATION_ATTEMPTS; attempt += 1) {
    const existingMember = await getMember(studentId);
    const plan = planMemberRegistration(
      existingMember?.registration_version ?? null,
      selectedOrganizationId,
    );

    if (plan.status === "exists") {
      return { status: "exists" };
    }

    const memberPut = {
      TableName: tableName(),
      Item: {
        PK: key,
        SK: key,
        ...details,
        student_id: studentId,
        current_organization: plan.currentOrganization,
        registration_version: plan.registrationVersion,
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
        const memberNow = await getMember(studentId);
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
    `Could not register student ${studentId} after concurrent updates`,
  );
}

export async function getMember(studentId: string): Promise<Member | null> {
  const trimmed = studentId.trim();
  if (!trimmed) {
    return null;
  }

  const keyed = memberItemKey(trimmed);
  const member = await getMemberByKey(keyed);
  if (member) {
    return member;
  }

  if (keyed !== trimmed) {
    return getMemberByKey(trimmed);
  }

  return null;
}

export type UpdateCurrentOrganizationResult =
  | { status: "updated" }
  | { status: "member-not-found" }
  | { status: "invalid-organization" };

export async function updateMemberCurrentOrganization(
  studentId: string,
  organizationId: string,
): Promise<UpdateCurrentOrganizationResult> {
  const member = await getMember(studentId);
  if (!member) {
    return { status: "member-not-found" };
  }

  if (organizationId) {
    const organization = await getOrganization(organizationId);
    if (!organization) {
      return { status: "invalid-organization" };
    }
  }

  const memberKey = memberItemKey(studentId);

  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: {
          PK: memberKey,
          SK: memberKey,
        },
        UpdateExpression: "SET current_organization = :organization",
        ExpressionAttributeValues: {
          ":organization": organizationId,
        },
        ConditionExpression: "attribute_exists(PK) AND attribute_exists(SK)",
      }),
    );
    return { status: "updated" };
  } catch (error: unknown) {
    if (isConditionalCheckFailed(error)) {
      return { status: "member-not-found" };
    }
    throw error;
  }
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

  const studentId =
    typeof item.student_id === "string" && item.student_id
      ? item.student_id
      : studentIdFromMemberKey(pk);

  return {
    PK: pk,
    SK: sk,
    full_name: typeof item.full_name === "string" ? item.full_name : "",
    student_id: studentId,
    course: typeof item.course === "string" ? item.course : "",
    department: typeof item.department === "string" ? item.department : "",
    email: typeof item.email === "string" ? item.email : "",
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

const MEMBER_KEY_PREFIX = "MEMBER#";
// The scan projects only the columns the member list needs; course/department
// stay unparsed so the rows cannot be mistaken for a full Member item.
const MEMBER_LIST_PROJECTION = "PK, SK, full_name, student_id, email";

export async function listMembers(): Promise<RegisteredMember[]> {
  const members: RegisteredMember[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;

  do {
    const result = await dynamodb.send(
      new ScanCommand({
        ...(exclusiveStartKey
          ? { ExclusiveStartKey: exclusiveStartKey }
          : {}),
        TableName: tableName(),
        FilterExpression: "begins_with(PK, :memberPrefix) AND PK = SK",
        ExpressionAttributeValues: {
          ":memberPrefix": MEMBER_KEY_PREFIX,
        },
        ProjectionExpression: MEMBER_LIST_PROJECTION,
      }),
    );

    for (const item of result.Items ?? []) {
      const member = registeredMemberFromRecord(
        item as Record<string, unknown>,
      );
      if (member) {
        members.push(member);
      }
    }

    exclusiveStartKey = result.LastEvaluatedKey as
      | Record<string, unknown>
      | undefined;
  } while (exclusiveStartKey);

  return members;
}

function registeredMemberFromRecord(
  item: Record<string, unknown>,
): RegisteredMember | null {
  const pk = typeof item.PK === "string" ? item.PK : "";
  const sk = typeof item.SK === "string" ? item.SK : "";

  if (
    !pk.startsWith(MEMBER_KEY_PREFIX) ||
    sk !== pk ||
    !studentIdFromMemberKey(pk)
  ) {
    return null;
  }

  return {
    full_name: typeof item.full_name === "string" ? item.full_name : "",
    student_id:
      typeof item.student_id === "string" && item.student_id
        ? item.student_id
        : studentIdFromMemberKey(pk),
    email: typeof item.email === "string" ? item.email : "",
  };
}

function isConditionalCheckFailed(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: string }).name === "ConditionalCheckFailedException"
  );
}

function isTransactionCanceled(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: string }).name === "TransactionCanceledException"
  );
}
