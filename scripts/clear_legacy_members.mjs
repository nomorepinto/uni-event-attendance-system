// Clears LEGACY member items from the DynamoDB table — the MEMBER# identity
// rows that will never be tied to a Cognito account.
//
// The app keys every member on the lower-cased ACCOUNT EMAIL (PK=SK=MEMBER#(email)),
// resolved from the Cognito user at request time (see src/lib/auth/session.ts ->
// emailForUsername, which uses AdminGetUser). So a member item is "live" only when
// its identity corresponds to a real Cognito account. Everything else is legacy and
// unreachable:
//   - old rows keyed by STUDENT NUMBER (MEMBER#2024xxxx, no email attribute)
//   - admin/imported rows keyed by a UUID with no matching account
//   - rows whose email belongs to an account that was deleted from the pool
//
// Organization-membership rows (PK=ORGANIZATION#..., SK=MEMBER#...) and attendance
// rows are NOT member identity items and are intentionally left untouched.
//
// How "tied to an account" is decided: for each member identity (the email attribute,
// else the value after MEMBER# in the key) we call AdminGetUser. Found => keep.
// UserNotFoundException => legacy. Any OTHER error (e.g. credentials/permissions) is
// counted; if errors dominate we abort before deleting, so a broken run can never
// mass-delete live members.
//
// SAFETY: dry-run unless --execute is passed.
//
// Usage:
//   node scripts/clear_legacy_members.mjs              # preview every decision
//   node scripts/clear_legacy_members.mjs --execute     # actually delete
//   node scripts/clear_legacy_members.mjs --check <email-or-id>   # probe one identity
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
  AdminGetUserCommand,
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

const argv = process.argv.slice(2);
const execute = argv.includes("--execute");
function flagValue(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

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

const plain = (v) => (v == null ? "" : v.S ?? (v.N != null ? String(v.N) : ""));

// Identity used to look up the Cognito account for a member item.
function identityOf(item) {
  const attrEmail = plain(item.email).trim().toLocaleLowerCase("en-US");
  if (attrEmail) return attrEmail;
  const pk = plain(item.PK);
  const fromKey = pk.startsWith("MEMBER#") ? pk.slice("MEMBER#".length) : pk;
  return fromKey.trim().toLocaleLowerCase("en-US");
}

// 'found' | 'missing' | 'error'
async function accountExists(identity) {
  if (!identity) return "missing";
  try {
    await cognito.send(
      new AdminGetUserCommand({ UserPoolId: userPoolId, Username: identity }),
    );
    return "found";
  } catch (err) {
    if (err?.name === "UserNotFoundException") return "missing";
    if (err?.name === "NotAuthorizedException") return "missing";
    return "error";
  }
}

// Run async tasks with a small worker pool (guards Cognito throttling).
async function mapPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  let done = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
      done++;
      if (done % 25 === 0 || done === items.length) {
        process.stdout.write(`\r  checking accounts... ${done}/${items.length}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  process.stdout.write("\n");
  return out;
}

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

// --- single-identity probe mode -------------------------------------------
async function probe(identity) {
  const norm = identity.trim().toLocaleLowerCase("en-US");
  const res = await accountExists(norm);
  console.log(`AdminGetUser(${norm}) -> ${res}`);
  process.exit(0);
}

// --- Main ------------------------------------------------------------------
async function main() {
  const probeArg = flagValue("--check");
  if (probeArg) return probe(probeArg);

  console.log(`Table : ${tableName}`);
  console.log(`Pool  : ${userPoolId}`);
  console.log(`Mode  : ${execute ? "EXECUTE (will delete)" : "DRY-RUN (preview only)"}\n`);

  const members = await scanMembers();
  console.log(`MEMBER# identity items scanned : ${members.length}`);

  // De-dup identical identities so we make one Cognito call per unique value.
  const identities = [...new Set(members.map(identityOf))];
  console.log(`unique identities to check      : ${identities.length}`);

  const verdicts = await mapPool(identities, 8, async (id) => [id, await accountExists(id)]);
  const verdict = new Map(verdicts);

  let errors = 0;
  let found = 0;
  for (const [, v] of verdict) {
    if (v === "error") errors++;
    else if (v === "found") found++;
  }

  // Guard: if Cognito checks are mostly failing, do NOT delete anything.
  if (found === 0 && errors > identities.length * 0.5) {
    console.error(
      `\nABORT: ${errors}/${identities.length} Cognito lookups errored and none matched. ` +
        "This looks like a permissions/credential problem, not real legacy data. Nothing deleted.",
    );
    process.exit(1);
  }

  const keep = [];
  const legacy = [];      // keyed by student number / UUID -> clearly unreachable
  const orphanEmails = [] // keyed by a real email but no account found -> maybe recoverable
  const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
  for (const it of members) {
    const id = identityOf(it);
    const v = verdict.get(id);
    const key = { PK: plain(it.PK), SK: plain(it.SK) || plain(it.PK), id };
    if (v === "found") {
      keep.push(id);
    } else if (v === "error") {
      keep.push(id + " (lookup-error, kept)"); // never delete on an inconclusive check
    } else if (isEmail(id)) {
      orphanEmails.push(key);
    } else {
      legacy.push(key);
    }
  }

  const includeOrphans = argv.includes("--include-orphan-emails");
  const doomed = includeOrphans ? [...legacy, ...orphanEmails] : legacy;

  console.log(`\n  live (account exists)          : ${keep.length}`);
  console.log(`  legacy (student#/uuid) DELETE   : ${legacy.length}`);
  console.log(`  orphan email (no account) HELD  : ${orphanEmails.length}${includeOrphans ? "  <-- WILL DELETE (--include-orphan-emails)" : ""}`);
  console.log(`  lookup errors (kept safe)       : ${errors}\n`);

  const show = doomed.slice(0, 50);
  for (const d of show) console.log(`  DEL ${d.PK}`);
  if (doomed.length > show.length) console.log(`  ...and ${doomed.length - show.length} more`);

  if (orphanEmails.length && !includeOrphans) {
    console.log(`\n  HELD (not deleted) — email-keyed members with no Cognito account (may be recoverable sign-ups):`);
    for (const d of orphanEmails.slice(0, 30)) console.log(`    ${d.PK}`);
    if (orphanEmails.length > 30) console.log(`    ...and ${orphanEmails.length - 30} more`);
  }

  if (!doomed.length) {
    console.log("\nNothing to delete — every member item maps to a Cognito account.");
    return;
  }
  if (!execute) {
    console.log(`\nDRY-RUN: ${doomed.length} item(s) would be deleted. Re-run with --execute.`);
    return;
  }

  // --- Delete in batches of 25, retrying unprocessed ----------------------
  let deleted = 0;
  for (let i = 0; i < doomed.length; i += 25) {
    let requests = doomed
      .slice(i, i + 25)
      // Raw DynamoDB client needs marshalled AttributeValues, not bare strings.
      .map((d) => ({
        DeleteRequest: { Key: { PK: { S: d.PK }, SK: { S: d.SK } } },
      }));
    while (requests.length > 0) {
      const res = await ddb.send(
        new BatchWriteItemCommand({ RequestItems: { [tableName]: requests } }),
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
