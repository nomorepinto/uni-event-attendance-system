import { createHmac } from "node:crypto";

/**
 * Computes the Cognito app-client SecretHash for a user:
 *   base64(HMAC_SHA256(clientSecret, username + clientId))
 *
 * Kept as a pure helper (no config / no `server-only` import) so both the
 * direct Cognito client and the SQS producer can share it. The queued actions
 * carry a pre-computed hash in the message body so the consumer Lambda never
 * needs the client secret.
 */
export function computeSecretHash(
  username: string,
  clientId: string,
  clientSecret: string,
): string {
  return createHmac("sha256", clientSecret)
    .update(`${username}${clientId}`)
    .digest("base64");
}
