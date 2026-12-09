import {
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  ResendConfirmationCodeCommand,
  RevokeTokenCommand,
  SignUpCommand,
} from "@aws-sdk/client-cognito-identity-provider";

/**
 * SQS consumer for buffered, non-interactive Cognito operations. Its Lambda
 * reserved concurrency (set in template.yaml) is the throttle cap; on a
 * retryable error the record is failed so SQS redelivers with backoff, and
 * after maxReceiveCount it lands in the DLQ.
 *
 * The message body can carry a sign-up password, so it is never logged.
 */

type Action =
  | "signUp"
  | "forgotPassword"
  | "resendConfirmation"
  | "revoke"
  | "confirmSignUp"
  | "confirmForgotPassword";

type Message = {
  action?: Action;
  email?: string;
  code?: string;
  password?: string;
  newPassword?: string;
  fullName?: string;
  secretHash?: string;
  token?: string;
};

const CLIENT_ID = process.env.COGNITO_CLIENT_ID;

// Built once per container. maxAttempts + adaptive retry ride out transient
// throttling inside a single call; the queue absorbs what's left over.
const client = new CognitoIdentityProviderClient({
  maxAttempts: 6,
  retryMode: "adaptive",
});

// Errors that are safe to retry: throttling, transient service/network faults.
// Everything not recognised as terminal falls through to retry as well, so a
// genuinely stuck message ends up in the DLQ rather than being silently acked.
const RETRYABLE = new Set([
  "TooManyRequestsException",
  "LimitExceededException",
  "ThrottlingException",
  "TooManyFailedAttemptsException",
  "TooManyRequests",
  "Throttling",
  "InternalErrorException",
  "ServiceUnavailableException",
  "NetworkError",
  "TimeoutError",
]);

// Errors that will never succeed on retry — ack them so they don't spin to the
// DLQ. UsernameExistsException is handled inline in `signUp`.
const TERMINAL = new Set([
  "InvalidParameterException",
  "InvalidPasswordException",
  "UserNotFoundException",
  "UserNotConfirmedException",
  "UserLambdaValidationException",
  "CodeMismatchException",
  "ExpiredCodeException",
  "InvalidEmailRoleAccessPolicyException",
  "AliasUsageException",
  "InvalidGrantException",
  "InvalidTokenException",
]);

function errorName(error: unknown): string {
  return error instanceof Error && "name" in error ? error.name : "Unknown";
}

async function runAction(message: Message): Promise<void> {
  const clientId = requireClientId();

  switch (message.action) {
    case "signUp":
      try {
        await client.send(
          new SignUpCommand({
            ClientId: clientId,
            Username: message.email,
            Password: message.password,
            SecretHash: message.secretHash,
            UserAttributes: [
              { Name: "email", Value: message.email },
              { Name: "name", Value: message.fullName },
            ],
          }),
        );
      } catch (error) {
        // Idempotent: the account already exists, which is the outcome we want.
        if (errorName(error) === "UsernameExistsException") {
          return;
        }
        throw error;
      }
      return;

    case "forgotPassword":
      await client.send(
        new ForgotPasswordCommand({
          ClientId: clientId,
          Username: message.email,
          SecretHash: message.secretHash,
        }),
      );
      return;

    case "resendConfirmation":
      await client.send(
        new ResendConfirmationCodeCommand({
          ClientId: clientId,
          Username: message.email,
          SecretHash: message.secretHash,
        }),
      );
      return;

    case "confirmSignUp":
      await client.send(
        new ConfirmSignUpCommand({
          ClientId: clientId,
          Username: message.email,
          ConfirmationCode: message.code,
          SecretHash: message.secretHash,
        }),
      );
      return;

    case "confirmForgotPassword":
      await client.send(
        new ConfirmForgotPasswordCommand({
          ClientId: clientId,
          Username: message.email,
          ConfirmationCode: message.code,
          Password: message.newPassword,
          SecretHash: message.secretHash,
        }),
      );
      return;

    case "revoke":
      await client.send(
        new RevokeTokenCommand({
          ClientId: clientId,
          Token: message.token,
        }),
      );
      return;

    default:
      // Unknown action: nothing sensible to do, and retrying won't help.
      console.warn("Ignoring message with unknown action", {
        action: message.action ?? "(missing)",
      });
      return;
  }
}

function requireClientId(): string {
  if (!CLIENT_ID) {
    // Missing config is a deploy error — keep retrying so it surfaces loudly.
    throw new Error("COGNITO_CLIENT_ID is not set");
  }
  return CLIENT_ID;
}

type SqsRecord = { messageId: string; body: string };
type SqsEvent = { Records: SqsRecord[] };

export const handler = async (
  event: SqsEvent,
): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> => {
  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    let message: Message;
    try {
      message = JSON.parse(record.body) as Message;
    } catch {
      // Malformed JSON is unrecoverable — drop it rather than redrive forever.
      console.error("Dropping non-JSON message body");
      continue;
    }

    try {
      await runAction(message);
    } catch (error) {
      const name = errorName(error);
      if (RETRYABLE.has(name)) {
        console.warn("Cognito call throttled/transient; requesting redelivery", {
          action: message.action,
          error: name,
        });
        batchItemFailures.push({ itemIdentifier: record.messageId });
      } else if (TERMINAL.has(name)) {
        console.warn("Cognito call rejected permanently; acking", {
          action: message.action,
          error: name,
        });
      } else {
        // Unrecognised: treat as retryable so it becomes visible in the DLQ.
        console.error("Unexpected Cognito error; requesting redelivery", {
          action: message.action,
          error: name,
        });
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
  }

  return { batchItemFailures };
};
