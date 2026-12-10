// Clears LEGACY member items from the DynamoDB table — the MEMBER# identity
// rows that will never be tied to a Cognito account.
//
// The app keys every member on the lower-cased ACCOUNT EMAIL (PK=SK=MEMBER#(email)),
// resolved from the Cognito user at request time. So a member item is "live" only
// when its identity is a real email that exists in the user pool. Everything else
// is legacy and unreachable:
//   - old rows keyed by STUDENT NUMBER (MEMBER#2024xxxx, no email attribute)
//   - admin/imported rows keyed by a UUID (MEMBER#<uuid>)
//   - rows whose email belongs to an account that was deleted from the pool
//
// Organization-membership rows (PK=ORGANIZATION#..., SK=MEMBER#...) and attendance
// rows are NOT member identity items and are intentionally left untouched.
//
// SAFETY: dry-run unless --execute is passed, and it aborts if the Cognito user
// list is empty (a listing failure must never wipe the whole table).
//
// Usage:
//   node scripts/clear_legacy_members.mjs            # preview only
//   node scripts/clear_legacy_members.mjs --execute   # actually delete
//
// Reads AWS_REGION, DYNAMODB_TABLE_NAME, COGNITO_USER_POOL_ID (+ creds) from .env.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  DynamoDBClient,
  ScanCommand,
  BatchWriteItemCommand,
} from "@aws-sdk/client-dynamodb";
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

const here = dirname(fileURLToPath(import.meta.url));

// --- Load .env (no external dep) ------------------------------------------
function loadEnv() {
  const envPath = join(here, "..", ".env");
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx < 1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadEnv();

const execute = process.argv.slice(2).includes("--execute");
const region = (process.env.AWS_REGION || "ap-southeast-1").trim();
const tableName = (process.env.DYNAMODB_TABLE_NAME || "").trim();
const userPoolId = (process.env.COGNITO_USER_POOL_ID || "").trim();

if (!tableName) {
  console.error("ERROR: DYNAMODB_TABLE_NAME not found in .env");
  process.exit(2);
}
if (!userPoolId) {
  console.error("ERROR: COGNITO_USER_POOL_ID not found in .env");
  process.exit(2);
}

const ddb = new DynamoDBClient({ region });
const cognito = new CognitoIdentityProviderClient({ region });

// --- 1. Collect every email that has a Cognito account --------------------
async function listCognitoEmails() {
  const emails = new Set();
  let PaginationAttribute;
  do {
    const res = await cognito.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        AttributesRequested: ["email"],
        Limit: 60,
        PaginationAttribute,
      }),
    );
    for (const u of res.Users ?? []) {
      const email = (u.Attributes ?? []).find((a) => a.Name === "email")?.Value;
      if (email) emails.add(email.trim().toLocaleLowerCase("en-US"));
    }
    PaginationAttribute = res.PaginationToken;
  } while (PaginationAttribute);
  return emails;
}

// --- 2. Scan MEMBER# identity items ---------------------------------------
const plain = (v) => (v == null ? "" : v.S ?? (v.N != null ? String(v.N) : ""));

async function scanMembers() {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: tableName,
        FilterExpression: "begins_with(#pk, :prefix)",
        ExpressionAttributeNames: { "#pk": "PK" },
        ExpressionAttributeValues: { ":prefix": { S: "MEMBER#" } },
        ProjectionExpression: "PK, SK, email",
        ExclusiveStartKey,
      }),
    );
    for (const it of res.Items ?? []) items.push(it);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

function identityOf(item) {
  const attrEmail = plain(item.email).trim().toLocaleLowerCase("en-US");
  if (attrEmail) return attrEmail;
  const pk = plain(item.PK);
  const fromKey = pk.startsWith("MEMBER#") ? pk.slice("MEMBER#".length) : pk;
  return fromKey.trim().toLocaleLowerCase("en-US");
}

// --- 3. Main --------------------------------------------------------------
async function main() {
  console.log(`Table : ${tableName}`);
  console.log(`Pool  : ${userPoolId}`);
  console.log(`Mode  : ${execute ? "EXECUTE (will delete)" : "DRY-RUN (preview only)"}\n`);

  const cognitoEmails = await listCognitoEmails();
  console.log(`Cognito accounts with an email: ${cognitoEmails.size}`);

  if (cognitoEmails.size === 0) {
    console.error(
      "\nABORT: no Cognito emails were listed. Refusing to delete members — " +
        "a listing/permission failure would otherwise wipe the entire table.",
    );
    process.exit(1);
  }

  const members = await scanMembers();
  console.log(`MEMBER# identity items scanned : ${members.length}`);

  const keep = [];
  const doomed = [];
  for (const it of members) {
    const id = identityOf(it);
    if (id && cognitoEmails.has(id)) keep.push(id);
    else doomed.push({ PK: plain(it.PK), SK: plain(it.SK) || plain(it.PK), id });
  }

  console.log(`  live (tied to an account)    : ${keep.length}`);
  console.log(`  legacy (to delete)           : ${doomed.length}\n`);

  const show = doomed.slice(0, 50);
  for (const d of show) console.log(`  DEL ${d.PK}   (identity: ${d.id || "(blank)"})`);
  if (doomed.length > show.length) console.log(`  ...and ${doomed.length - show.length} more`);

  if (!doomed.length) {
    console.log("\nNothing to delete — every member item maps to a Cognito account.");
    return;
  }

  if (!execute) {
    console.log(`\nDRY-RUN: ${doomed.length} item(s) would be deleted. Re-run with --execute.`);
    return;
  }

  // --- 4. Delete in batches of 25, retrying unprocessed --------------------
  let deleted = 0;
  for (let i = 0; i < doomed.length; i += 25) {
    let requests = doomed
      .slice(i, i + 25)
      .map((d) => ({ DeleteRequest: { Key: { PK: d.PK, SK: d.SK } } }));

    while (requests.length > 0) {
      const res = await ddb.send(
        new BatchWriteItemCommand({
          RequestItems: { [tableName]: requests },
        }),
      );
      deleted += requests.length - (res.UnprocessedItems?.[tableName]?.length ?? 0);
      requests = res.UnprocessedItems?.[tableName] ?? [];
    }
    process.stdout.write(`\r  deleted ${deleted}/${doomed.length}`);
  }
  console.log(`\n\nDone. Deleted ${deleted} legacy member item(s).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nFATAL:", err?.name || "Error", err?.message || err);
    process.exit(1);
  });
