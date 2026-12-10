import "server-only";

import {
  BatchGetCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { dynamodb, tableName } from "@/lib/dynamodb/client";
import {
  normalizeOrganizationName,
} from "@/lib/organization-csv";
import type { OrganizationOption } from "@/lib/organizations";
import {
  ORGANIZATION_GSI3PK,
  organizationIdFromKey,
  organizationItemKey,
} from "@/store/dynamodb-keys";

export const ORGANIZATION_GSI4PK = "ORGANIZATION";
export const ORGANIZATION_GSI4_NAME = "GSI4";

type OrganizationRecord = OrganizationOption & {
  normalizedName: string;
};

export type OrganizationImportRow = {
  name: string;
  organizationId: string;
  organizationIdProvided: boolean;
  rowNumber: number;
};

export class OrganizationImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrganizationImportError";
  }
}

export type OrganizationImportResult = {
  name: string;
  status: "created" | "updated";
};

export async function listOrganizations(): Promise<OrganizationOption[]> {
  return (await listOrganizationRecords()).map(
    ({ label, value, assignedEmail }) => ({
      label,
      value,
      ...(assignedEmail ? { assignedEmail } : {}),
    }),
  );
}

export async function getOrganization(
  organizationId: string,
): Promise<OrganizationOption | null> {
  const key = organizationItemKey(organizationId);
  const result = await dynamodb.send(
    new GetCommand({
      TableName: tableName(),
      Key: { PK: key, SK: key },
      ProjectionExpression: "PK, SK, org_name, normalized_org_name",
    }),
  );

  const record = result.Item
    ? organizationFromRecord(result.Item as Record<string, unknown>)
    : null;
  return record ? { label: record.label, value: record.value } : null;
}

export async function getOrganizations(
  organizationIds: string[],
): Promise<OrganizationOption[]> {
  const requestedIds = Array.from(
    new Set(organizationIds.map((value) => value.trim()).filter(Boolean)),
  );
  if (requestedIds.length === 0) {
    return [];
  }

  const found = new Map<string, OrganizationOption>();
  const name = tableName();

  for (let offset = 0; offset < requestedIds.length; offset += 100) {
    let keys = requestedIds.slice(offset, offset + 100).map((organizationId) => {
      const key = organizationItemKey(organizationId);
      return { PK: key, SK: key };
    });

    while (keys.length > 0) {
      const result = await dynamodb.send(
        new BatchGetCommand({
          RequestItems: {
            [name]: {
              Keys: keys,
              ProjectionExpression: "PK, SK, org_name, normalized_org_name",
            },
          },
        }),
      );

      for (const item of result.Responses?.[name] ?? []) {
        const record = organizationFromRecord(
          item as Record<string, unknown>,
        );
        if (record) {
          found.set(record.value, {
            label: record.label,
            value: record.value,
          });
        }
      }

      keys = (result.UnprocessedKeys?.[name]?.Keys ?? []) as {
        PK: string;
        SK: string;
      }[];
    }
  }

  return requestedIds.flatMap((organizationId) => {
    const organization = found.get(organizationId);
    return organization ? [organization] : [];
  });
}

export async function upsertOrganizations(
  rows: OrganizationImportRow[],
): Promise<OrganizationImportResult[]> {
  const existing = await listOrganizationRecords();
  const byNormalizedName = new Map(
    existing.map((organization) => [
      organization.normalizedName,
      organization,
    ]),
  );
  const byOrganizationId = new Map(
    existing.map((organization) => [organization.value, organization]),
  );
  const results: OrganizationImportResult[] = [];

  for (let offset = 0; offset < rows.length; offset += 10) {
    const chunk = rows.slice(offset, offset + 10);
    const chunkResults = await Promise.all(
      chunk.map(async (row): Promise<OrganizationImportResult> => {
        const normalizedName = normalizeOrganizationName(row.name);
        const existingOrganization = byNormalizedName.get(normalizedName);

        if (existingOrganization) {
          if (
            row.organizationIdProvided &&
            row.organizationId !== existingOrganization.value
          ) {
            throw new OrganizationImportError(
              `Row ${row.rowNumber} uses UUID "${row.organizationId}" for "${row.name}", but that organization already uses UUID "${existingOrganization.value}".`,
            );
          }
          await updateOrganization(
            existingOrganization.value,
            row.name,
            normalizedName,
          );
          return { name: row.name, status: "updated" };
        }

        const organizationWithId = byOrganizationId.get(row.organizationId);
        if (organizationWithId) {
          throw new OrganizationImportError(
            `Row ${row.rowNumber} uses UUID "${row.organizationId}", which already belongs to "${organizationWithId.label}".`,
          );
        }

        await createOrganization(
          row.organizationId,
          row.name,
          normalizedName,
        );
        byNormalizedName.set(normalizedName, {
          label: row.name,
          normalizedName,
          value: row.organizationId,
        });
        byOrganizationId.set(row.organizationId, {
          label: row.name,
          normalizedName,
          value: row.organizationId,
        });
        return { name: row.name, status: "created" };
      }),
    );
    results.push(...chunkResults);
  }

  return results;
}

async function listOrganizationRecords(): Promise<OrganizationRecord[]> {
  const records: OrganizationRecord[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;

  do {
    const result = await dynamodb.send(
      new QueryCommand({
        ...(exclusiveStartKey
          ? { ExclusiveStartKey: exclusiveStartKey }
          : {}),
        TableName: tableName(),
        IndexName: ORGANIZATION_GSI4_NAME,
        KeyConditionExpression: "GSI4PK = :organization",
        ExpressionAttributeValues: {
          ":organization": ORGANIZATION_GSI4PK,
        },
        ProjectionExpression:
          "PK, SK, org_name, normalized_org_name, assigned_email",
        ScanIndexForward: true,
      }),
    );

    for (const item of result.Items ?? []) {
      const organization = organizationFromRecord(
        item as Record<string, unknown>,
      );
      if (organization) {
        records.push(organization);
      }
    }

    exclusiveStartKey = result.LastEvaluatedKey as
      | Record<string, unknown>
      | undefined;
  } while (exclusiveStartKey);

  return records;
}

async function createOrganization(
  organizationId: string,
  name: string,
  normalizedName: string,
): Promise<void> {
  const key = organizationItemKey(organizationId);
  await dynamodb.send(
    new PutCommand({
      TableName: tableName(),
      Item: {
        PK: key,
        SK: key,
        GSI4PK: ORGANIZATION_GSI4PK,
        GSI4SK: `${normalizedName}#${organizationId}`,
        organization_id: organizationId,
        org_name: name,
        normalized_org_name: normalizedName,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    }),
  );
}

async function updateOrganization(
  organizationId: string,
  name: string,
  normalizedName: string,
): Promise<void> {
  const key = organizationItemKey(organizationId);
  await dynamodb.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK: key, SK: key },
      UpdateExpression:
        "SET GSI4PK = :gsi4pk, GSI4SK = :gsi4sk, organization_id = :organizationId, org_name = :name, normalized_org_name = :normalizedName REMOVE crypto_key",
      ExpressionAttributeValues: {
        ":gsi4pk": ORGANIZATION_GSI4PK,
        ":gsi4sk": `${normalizedName}#${organizationId}`,
        ":organizationId": organizationId,
        ":name": name,
        ":normalizedName": normalizedName,
      },
      ConditionExpression: "attribute_exists(PK) AND attribute_exists(SK)",
    }),
  );
}

export async function getOrganizationForAccount(
  username: string,
): Promise<OrganizationOption | null> {
  const account = username.trim().toLocaleLowerCase("en-US");
  if (!account) {
    return null;
  }

  const records = await listOrganizationRecords();
  const match = records.find(
    (record) => record.assignedEmail?.toLocaleLowerCase("en-US") === account,
  );

  return match ? { label: match.label, value: match.value } : null;
}

/**
 * Renames an existing organization in place. The UUID (and therefore every
 * event/membership reference) is untouched; only the name fields and the
 * alphabetized GSI4 sort key change. The UUID can never be reassigned, so the
 * identity is stable across a rename.
 */
export async function renameOrganization(
  organizationId: string,
  name: string,
): Promise<
  | { status: "updated" }
  | { status: "not-found" }
  | { status: "conflict"; conflictLabel: string }
> {
  const normalizedName = normalizeOrganizationName(name);
  const records = await listOrganizationRecords();
  const target = records.find(
    (record) => record.value === organizationId,
  );
  if (!target) {
    return { status: "not-found" };
  }

  if (target.normalizedName === normalizedName) {
    return { status: "updated" };
  }

  const conflict = records.find(
    (record) =>
      record.value !== organizationId &&
      record.normalizedName === normalizedName,
  );
  if (conflict) {
    return { status: "conflict", conflictLabel: conflict.label };
  }

  const key = organizationItemKey(organizationId);
  await dynamodb.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK: key, SK: key },
      UpdateExpression:
        "SET org_name = :name, normalized_org_name = :normalizedName, GSI4SK = :gsi4sk",
      ExpressionAttributeValues: {
        ":name": name.trim(),
        ":normalizedName": normalizedName,
        ":gsi4sk": `${normalizedName}#${organizationId}`,
      },
      ConditionExpression: "attribute_exists(PK) AND attribute_exists(SK)",
    }),
  );
  return { status: "updated" };
}

/**
 * Removes an organization from the registry. Blocked while the organization
 * still owns events (GSI3 link), because deleting the registry item would
 * orphan those events and make their organization unresolvable everywhere.
 */
export async function deleteOrganization(
  organizationId: string,
): Promise<
  | { status: "deleted" }
  | { status: "not-found" }
  | { status: "has-events" }
> {
  const existing = await getOrganization(organizationId);
  if (!existing) {
    return { status: "not-found" };
  }

  const organizationKey = organizationItemKey(organizationId);
  const eventProbe = await dynamodb.send(
    new QueryCommand({
      TableName: tableName(),
      IndexName: "GSI3",
      KeyConditionExpression: "GSI3PK = :gsi3pk AND GSI3SK = :gsi3sk",
      ExpressionAttributeValues: {
        ":gsi3pk": ORGANIZATION_GSI3PK,
        ":gsi3sk": organizationKey,
      },
      Limit: 1,
    }),
  );
  if ((eventProbe.Items?.length ?? 0) > 0) {
    return { status: "has-events" };
  }

  const key = organizationItemKey(organizationId);
  await dynamodb.send(
    new DeleteCommand({
      TableName: tableName(),
      Key: { PK: key, SK: key },
    }),
  );
  return { status: "deleted" };
}

/**
 * Assigns (or clears, when email is empty) the Cognito account that an
 * organization is locked to. An account can only ever back one organization,
 * so any previous holder of the email is cleared first.
 */
export async function assignOrganizationAccount(
  organizationId: string,
  email: string,
): Promise<{ status: "updated" } | { status: "not-found" }> {
  const existing = await getOrganization(organizationId);
  if (!existing) {
    return { status: "not-found" };
  }

  const normalizedEmail = email.trim().toLocaleLowerCase("en-US");

  // One account per organization: detach the email from any other org.
  if (normalizedEmail) {
    const records = await listOrganizationRecords();
    const holders = records.filter(
      (record) =>
        record.value !== organizationId &&
        record.assignedEmail?.toLocaleLowerCase("en-US") === normalizedEmail,
    );

    for (const holder of holders) {
      await setAssignedEmail(holder.value, "");
    }
  }

  await setAssignedEmail(organizationId, normalizedEmail);
  return { status: "updated" };
}

async function setAssignedEmail(
  organizationId: string,
  email: string,
): Promise<void> {
  const key = organizationItemKey(organizationId);
  await dynamodb.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK: key, SK: key },
      ...(email
        ? {
            UpdateExpression: "SET assigned_email = :email",
            ExpressionAttributeValues: { ":email": email },
          }
        : {
            UpdateExpression: "REMOVE assigned_email",
          }),
      ConditionExpression: "attribute_exists(PK) AND attribute_exists(SK)",
    }),
  );
}

function organizationFromRecord(
  item: Record<string, unknown>,
): OrganizationRecord | null {
  const pk = typeof item.PK === "string" ? item.PK : "";
  const sk = typeof item.SK === "string" ? item.SK : "";
  const label = typeof item.org_name === "string" ? item.org_name.trim() : "";
  const value = organizationIdFromKey(pk);

  if (
    !pk.startsWith("ORGANIZATION#") ||
    sk !== pk ||
    !label ||
    !value
  ) {
    return null;
  }

  const normalizedName =
    typeof item.normalized_org_name === "string" &&
    item.normalized_org_name.trim()
      ? item.normalized_org_name
      : normalizeOrganizationName(label);

  const assignedEmail =
    typeof item.assigned_email === "string" && item.assigned_email.trim()
      ? item.assigned_email.trim().toLocaleLowerCase("en-US")
      : "";

  return {
    label,
    normalizedName,
    value,
    ...(assignedEmail ? { assignedEmail } : {}),
  };
}
