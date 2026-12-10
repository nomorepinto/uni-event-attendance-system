// Recovers Cognito accounts for sign-ups that were lost while registration was
// buffered through SQS and failing on the Cognito sandbox email cap.
//
// During the outage /api/auth/register wrote the DynamoDB member item BEFORE
// enqueueing the Cognito sign-up, so those students already have a member row
// but no Cognito account. Each queued body is {action:'signUp',email,password,
// fullName,secretHash}. This script turns each into a CONFIRMED account (admin
// API, no email sent) with the user's chosen permanent password, then deletes
// the processed message. Non-signUp actions still sitting in these queues are
// stale and are simply deleted. Passwords are never printed.
//
// Usage:
//   node scripts/recover_cognito_signups.mjs --queue <url> [--dry-run]
//
// Reads AWS_REGION, COGNITO_USER_POOL_ID (and credentials) from .env.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  ReceiveMessageCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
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

// --- Args ------------------------------------------------------------------
const argv = process.argv.slice(2);
function flagValue(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}
const queueUrl = flagValue("--queue");
const dryRun = argv.includes("--dry-run");

const region = (process.env.AWS_REGION || "ap-southeast-1").trim();
const userPoolId = (process.env.COGNITO_USER_POOL_ID || "").trim();

if (!queueUrl) {
  console.error("ERROR: --queue <url> is required");
  process.exit(2);
}
if (!userPoolId) {
  console.error("ERROR: COGNITO_USER_POOL_ID not found in .env");
  process.exit(2);
}

const sqs = new SQSClient({ region });
const cognito = new CognitoIdentityProviderClient({ region });

const stats = { created: 0, existed: 0, dropped: 0, errors: 0, processed: 0 };
const seen = new Set();

async function userExists(username) {
  try {
    await cognito.send(
      new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
    );
    return true;
  } catch (err) {
    if (err?.name === "UserNotFoundException") {
      return false;
    }
    // Any other error: surface it, don't destroy the message.
    throw err;
  }
}

async function recoverSignUp(body) {
  const email = String(body.email).trim().toLowerCase();
  const name = body.fullName ? String(body.fullName) : email;
  const password = body.password ? String(body.password) : "";

  if (dryRun) {
    console.log(`  [dry-run] would create/confirm ${email}`);
    return "dryrun";
  }

  if (await userExists(email)) {
    console.log(`  exists   : ${email}`);
    return "existed";
  }

  await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      MessageAction: "SUPPRESS",
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
        { Name: "name", Value: name },
      ],
    }),
  );

  if (!password) {
    console.log(`  created  : ${email}  (NO PASSWORD IN MESSAGE)`);
    return "created-nopw";
  }

  await cognito.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: userPoolId,
      Username: email,
      Password: password,
      Permanent: true,
    }),
  );
  console.log(`  created  : ${email}  (${name})`);
  return "created";
}

async function main() {
  const attrs = await sqs.send(
    new GetQueueAttributesCommand({
      QueueUrl: queueUrl,
      AttributeNames: [
        "ApproximateNumberOfMessages",
        "ApproximateNumberOfMessagesNotVisible",
      ],
    }),
  );
  console.log(`Queue : ${queueUrl}`);
  console.log(
    `Visible=${attrs.Attributes?.ApproximateNumberOfMessages} ` +
      `InFlight=${attrs.Attributes?.ApproximateNumberOfMessagesNotVisible}`,
  );
  console.log(`DryRun: ${dryRun}\n`);

  let emptyPasses = 0;
  while (emptyPasses < 2) {
    const res = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 5,
        VisibilityTimeout: 120,
      }),
    );

    if (!res.Messages || res.Messages.length === 0) {
      emptyPasses++;
      continue;
    }
    emptyPasses = 0;

    for (const m of res.Messages) {
      stats.processed++;
      let body;
      try {
        body = JSON.parse(m.Body);
      } catch {
        console.log("  drop    : unparseable body");
        if (!dryRun) await del(m);
        stats.dropped++;
        continue;
      }

      if (body.action !== "signUp" || !body.email) {
        console.log(`  drop    : non-signUp action: ${body.action}`);
        if (!dryRun) await del(m);
        stats.dropped++;
        continue;
      }

      const key = String(body.email).trim().toLowerCase();
      if (seen.has(key)) {
        // Duplicate of an email already handled this run.
        if (!dryRun) await del(m);
        stats.dropped++;
        continue;
      }
      seen.add(key);

      try {
        const outcome = await recoverSignUp(body);
        if (outcome === "created" || outcome === "created-nopw") stats.created++;
        else if (outcome === "existed") stats.existed++;
        if (!dryRun) await del(m);
      } catch (err) {
        console.log(`  ERROR   : ${key} -> ${err?.name || "Error"}: ${err?.message}`);
        stats.errors++;
        // Leave the message visible so it can be retried on a later run.
      }
    }
  }

  console.log(
    `\nProcessed ${stats.processed} message(s): ` +
      `created=${stats.created} existed=${stats.existed} ` +
      `dropped=${stats.dropped} errors=${stats.errors}`,
  );
}

async function del(m) {
  await sqs.send(
    new DeleteMessageCommand({
      QueueUrl: queueUrl,
      ReceiptHandle: m.ReceiptHandle,
    }),
  );
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
