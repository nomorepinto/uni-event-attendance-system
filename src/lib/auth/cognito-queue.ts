import "server-only";

import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getCognitoConfig } from "@/lib/auth/config";
import { computeSecretHash } from "@/lib/auth/secret-hash";

/**
 * Non-interactive Cognito operations, buffered through SQS so a burst of
 * sign-ups / reminders / revocations is drained at the consumer's reserved
 * concurrency instead of tripping Cognito's per-account throttling.
 */
export type CognitoQueuedAction =
  | "signUp"
  | "forgotPassword"
  | "resendConfirmation"
  | "revoke"
  | "confirmSignUp"
  | "confirmForgotPassword";

/**
 * Actions routed through the queue when COGNITO_SQS_ACTIONS is unset. The
 * confirm-code actions are deliberately excluded: they must report a
 * wrong/expired code back to the user synchronously. Add any of them by name
 * in COGNITO_SQS_ACTIONS to opt in without a code change.
 */
const DEFAULT_QUEUED_ACTIONS: readonly CognitoQueuedAction[] = [
  "signUp",
  "forgotPassword",
  "resendConfirmation",
  "revoke",
];

const VALID_ACTIONS = new Set<string>([
  ...DEFAULT_QUEUED_ACTIONS,
  "confirmSignUp",
  "confirmForgotPassword",
]);

/**
 * Whether an action should be buffered through SQS. Controlled per deploy by
 * the COGNITO_SQS_ACTIONS env list so the migration is reversible per action
 * and per environment. Returns false (call Cognito directly) when the queue is
 * not configured, so a misconfigured environment degrades to the old path
 * rather than failing.
 */
export function shouldQueue(action: CognitoQueuedAction): boolean {
  if (!process.env.COGNITO_ACTION_QUEUE_URL?.trim()) {
    return false;
  }

  const configured = process.env.COGNITO_SQS_ACTIONS?.trim();
  const actions = configured
    ? configured
        .split(",")
        .map((token) => token.trim())
        .filter((token) => VALID_ACTIONS.has(token))
    : DEFAULT_QUEUED_ACTIONS;

  return actions.includes(action);
}

let sqs: SQSClient | undefined;

function getSQS(): SQSClient {
  if (!sqs) {
    const region = process.env.AWS_REGION?.trim();
    if (!region) {
      throw new Error("AWS_REGION environment variable is not set");
    }
    sqs = new SQSClient({ region });
  }

  return sqs;
}

function queueUrl(): string {
  const url = process.env.COGNITO_ACTION_QUEUE_URL?.trim();
  if (!url) {
    throw new Error("COGNITO_ACTION_QUEUE_URL environment variable is not set");
  }
  return url;
}

/**
 * Publishes one action to the FIFO queue. MessageGroupId keeps per-user
 * ordering (and lets content-based deduplication coalesce duplicate resend /
 * forgot clicks). Throws on failure so the caller can fall back to the direct
 * Cognito call.
 */
async function enqueue(
  groupId: string,
  body: Record<string, unknown>,
): Promise<void> {
  await getSQS().send(
    new SendMessageCommand({
      QueueUrl: queueUrl(),
      MessageGroupId: groupId,
      MessageBody: JSON.stringify(body),
    }),
  );
}

function hashFor(email: string): string {
  const config = getCognitoConfig();
  return computeSecretHash(email, config.clientId, config.clientSecret);
}

export async function enqueueSignUp(input: {
  email: string;
  password: string;
  fullName: string;
}): Promise<void> {
  await enqueue(input.email, {
    action: "signUp",
    email: input.email,
    password: input.password,
    fullName: input.fullName,
    secretHash: hashFor(input.email),
  });
}

export async function enqueueForgotPassword(email: string): Promise<void> {
  await enqueue(email, {
    action: "forgotPassword",
    email,
    secretHash: hashFor(email),
  });
}

export async function enqueueResendConfirmation(email: string): Promise<void> {
  await enqueue(email, {
    action: "resendConfirmation",
    email,
    secretHash: hashFor(email),
  });
}

export async function enqueueConfirmSignUp(
  email: string,
  code: string,
): Promise<void> {
  await enqueue(email, {
    action: "confirmSignUp",
    email,
    code,
    secretHash: hashFor(email),
  });
}

export async function enqueueConfirmForgotPassword(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<void> {
  await enqueue(input.email, {
    action: "confirmForgotPassword",
    email: input.email,
    code: input.code,
    newPassword: input.newPassword,
    secretHash: hashFor(input.email),
  });
}

export async function enqueueRevoke(refreshToken: string): Promise<void> {
  // No email to group by; a stable group id satisfies the FIFO requirement.
  await enqueue("revoke", {
    action: "revoke",
    token: refreshToken,
  });
}
