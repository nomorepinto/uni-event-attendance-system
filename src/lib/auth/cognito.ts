import "server-only";

import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  InitiateAuthCommand,
  ListUsersInGroupCommand,
  ResendConfirmationCodeCommand,
  RespondToAuthChallengeCommand,
  type AttributeType,
} from "@aws-sdk/client-cognito-identity-provider";
import { getCognitoConfig } from "@/lib/auth/config";
import { computeSecretHash } from "@/lib/auth/secret-hash";

export type CognitoTokenSet = {
  accessToken: string;
  idToken?: string;
  refreshToken?: string;
};

export type LoginResult =
  | { status: "success"; tokens: CognitoTokenSet }
  | { status: "new_password"; session: string };

/**
 * Normalises the many Cognito service exception names into a stable, small
 * set the API routes can turn into friendly messages.
 */
export class CognitoError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "CognitoError";
    this.code = code;
  }
}

let client: CognitoIdentityProviderClient | undefined;

function getClient(): CognitoIdentityProviderClient {
  if (!client) {
    const region = process.env.AWS_REGION?.trim();
    if (!region) {
      throw new CognitoError("config", "AWS_REGION environment variable is not set");
    }
    client = new CognitoIdentityProviderClient({ region });
  }

  return client;
}

function secretHash(username: string): string {
  const config = getCognitoConfig();
  return computeSecretHash(username, config.clientId, config.clientSecret);
}

function rethrow(error: unknown): never {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "Generic";
  throw new CognitoError(name);
}

function readTokens(
  auth:
    | {
        AccessToken?: string;
        IdToken?: string;
        RefreshToken?: string;
      }
    | undefined,
): CognitoTokenSet {
  if (!auth?.AccessToken) {
    throw new CognitoError("Generic");
  }

  return {
    accessToken: auth.AccessToken,
    idToken: auth.IdToken,
    refreshToken: auth.RefreshToken,
  };
}

export async function signUpAttendee(profile: {
  email: string;
  password: string;
  fullName: string;
}): Promise<{ userSub: string; confirmationNeeded: boolean }> {
  const config = getCognitoConfig();

  // Email verification is disabled for this flow. Cognito's built-in (sandbox)
  // emailer caps at 50 messages/day and rejects SignUp with
  // LimitExceededException once exhausted, so confirmation codes never arrive
  // during a registration burst. The account is created through the admin API
  // instead: MessageAction=SUPPRESS sends no email, and a permanent password
  // makes the account CONFIRMED so the attendee can sign in immediately. This
  // bypasses email verification entirely without a domain or SES production.
  const attributes: AttributeType[] = [
    { Name: "email", Value: profile.email },
    { Name: "email_verified", Value: "true" },
    { Name: "name", Value: profile.fullName },
  ];

  try {
    const created = await getClient().send(
      new AdminCreateUserCommand({
        UserPoolId: config.userPoolId,
        Username: profile.email,
        MessageAction: "SUPPRESS",
        UserAttributes: attributes,
      }),
    );

    await getClient().send(
      new AdminSetUserPasswordCommand({
        UserPoolId: config.userPoolId,
        Username: profile.email,
        Password: profile.password,
        Permanent: true,
      }),
    );

    return {
      userSub:
        created.User?.Attributes?.find(
          (attribute: AttributeType) => attribute.Name === "sub",
        )?.Value ?? "",
      confirmationNeeded: false,
    };
  } catch (error) {
    rethrow(error);
  }
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  const config = getCognitoConfig();

  try {
    await getClient().send(
      new ConfirmSignUpCommand({
        ClientId: config.clientId,
        SecretHash: secretHash(email),
        Username: email,
        ConfirmationCode: code,
      }),
    );
  } catch (error) {
    rethrow(error);
  }
}

export async function resendConfirmationCode(email: string): Promise<void> {
  const config = getCognitoConfig();

  try {
    await getClient().send(
      new ResendConfirmationCodeCommand({
        ClientId: config.clientId,
        SecretHash: secretHash(email),
        Username: email,
      }),
    );
  } catch (error) {
    rethrow(error);
  }
}

export async function login(email: string, password: string): Promise<LoginResult> {
  const config = getCognitoConfig();

  try {
    const response = await getClient().send(
      new InitiateAuthCommand({
        AuthFlow: "USER_PASSWORD_AUTH",
        ClientId: config.clientId,
        AuthParameters: {
          USERNAME: email,
          PASSWORD: password,
          SECRET_HASH: secretHash(email),
        },
      }),
    );

    if (response.ChallengeName === "NEW_PASSWORD_REQUIRED") {
      return { status: "new_password", session: response.Session ?? "" };
    }

    return { status: "success", tokens: readTokens(response.AuthenticationResult) };
  } catch (error) {
    rethrow(error);
  }
}

export async function completeNewPassword(input: {
  email: string;
  newPassword: string;
  session: string;
}): Promise<CognitoTokenSet> {
  const config = getCognitoConfig();

  try {
    const response = await getClient().send(
      new RespondToAuthChallengeCommand({
        ClientId: config.clientId,
        ChallengeName: "NEW_PASSWORD_REQUIRED",
        Session: input.session,
        ChallengeResponses: {
          USERNAME: input.email,
          NEW_PASSWORD: input.newPassword,
          SECRET_HASH: secretHash(input.email),
        },
      }),
    );

    return readTokens(response.AuthenticationResult);
  } catch (error) {
    rethrow(error);
  }
}

export async function forgotPassword(email: string): Promise<void> {
  const config = getCognitoConfig();

  try {
    await getClient().send(
      new ForgotPasswordCommand({
        ClientId: config.clientId,
        SecretHash: secretHash(email),
        Username: email,
      }),
    );
  } catch (error) {
    rethrow(error);
  }
}

export async function confirmForgotPassword(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<void> {
  const config = getCognitoConfig();

  try {
    await getClient().send(
      new ConfirmForgotPasswordCommand({
        ClientId: config.clientId,
        SecretHash: secretHash(input.email),
        Username: input.email,
        ConfirmationCode: input.code,
        Password: input.newPassword,
      }),
    );
  } catch (error) {
    rethrow(error);
  }
}

/**
 * Confirms that an email maps to an enabled Cognito user that belongs to the
 * admin group, so super-admins can only assign organizations to real org
 * accounts. Returns the normalized email on success, or a CognitoError.
 */
export async function verifyAdminAccount(email: string): Promise<string> {
  const config = getCognitoConfig();
  const username = email.trim().toLowerCase();

  try {
    await getClient().send(
      new AdminGetUserCommand({
        UserPoolId: config.userPoolId,
        Username: username,
      }),
    );

    const groups = await getClient().send(
      new AdminListGroupsForUserCommand({
        UserPoolId: config.userPoolId,
        Username: username,
      }),
    );

    const groupNames = (groups.Groups ?? [])
      .map((group) => group.GroupName)
      .filter((name): name is string => typeof name === "string");

    if (!groupNames.includes(config.adminGroup)) {
      throw new CognitoError(
        "NotInAdminGroup",
        "That account is not a member of the organization admin group.",
      );
    }

    return username;
  } catch (error) {
    if (error instanceof CognitoError) {
      throw error;
    }
    rethrow(error);
  }
}

/**
 * Lists the lower-cased emails of every account in a Cognito group. The pool
 * stores a generated UUID as the user name, so each group member's username is
 * resolved back to its email (cached) before it is returned. Used by the
 * super-admin /accounts registry to show who holds admin / super-admin access.
 */
export async function listGroupEmails(groupName: string): Promise<string[]> {
  const config = getCognitoConfig();
  const emails: string[] = [];
  let nextToken: string | undefined;

  try {
    do {
      const result = await getClient().send(
        new ListUsersInGroupCommand({
          UserPoolId: config.userPoolId,
          GroupName: groupName,
          Limit: 60,
          ...(nextToken ? { NextToken: nextToken } : {}),
        }),
      );

      for (const user of result.Users ?? []) {
        const username = typeof user.Username === "string" ? user.Username : "";
        if (!username) {
          continue;
        }
        const email = await emailForUsername(username);
        if (email) {
          emails.push(email);
        }
      }

      nextToken = result.NextToken ?? undefined;
    } while (nextToken);
  } catch (error) {
    rethrow(error);
  }

  return Array.from(new Set(emails));
}

/**
 * Grants an existing Cognito account membership of a group. The email is passed
 * to AdminGetUser first (which accepts the email alias) so a missing account
 * surfaces as UserNotFoundException and the add uses the pool's stored user
 * name rather than the alias. Does nothing special if already a member.
 */
export async function addAccountToGroup(
  email: string,
  groupName: string,
): Promise<void> {
  const config = getCognitoConfig();
  const alias = email.trim().toLocaleLowerCase("en-US");

  try {
    const user = await getClient().send(
      new AdminGetUserCommand({
        UserPoolId: config.userPoolId,
        Username: alias,
      }),
    );

    await getClient().send(
      new AdminAddUserToGroupCommand({
        UserPoolId: config.userPoolId,
        GroupName: groupName,
        Username: user.Username ?? alias,
      }),
    );
  } catch (error) {
    rethrow(error);
  }
}

const identityCache = new Map<string, { email: string; expiresAt: number }>();
const IDENTITY_CACHE_MS = 10 * 60 * 1000;

/**
 * Resolves a Cognito user name to the account's email.
 *
 * This pool is configured with UsernameAttributes = ["email"], which makes
 * Cognito store a generated UUID as the user name — that UUID, not the address,
 * is what the tokens' `username` claim carries. Everything the app keys on
 * (the MEMBER# item, an organization's assigned_email) uses the lower-cased
 * email, so the claim has to be translated before it is trusted as an identity.
 * Results are cached because the session guards run on every request.
 */
export async function emailForUsername(username: string): Promise<string> {
  const key = username.trim();
  if (!key) {
    return "";
  }

  const cacheKey = key.toLocaleLowerCase("en-US");
  const cached = identityCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.email;
  }

  const config = getCognitoConfig();

  try {
    const user = await getClient().send(
      new AdminGetUserCommand({
        UserPoolId: config.userPoolId,
        Username: key,
      }),
    );
    const email = (user.UserAttributes ?? []).find(
      (attribute) => attribute.Name === "email",
    )?.Value;

    if (!email) {
      return "";
    }

    const normalized = email.trim().toLocaleLowerCase("en-US");
    identityCache.set(cacheKey, {
      email: normalized,
      expiresAt: Date.now() + IDENTITY_CACHE_MS,
    });

    return normalized;
  } catch (error) {
    console.error("Could not resolve the account email for this session:", error);
    return "";
  }
}

export async function refreshAccessToken(
  refreshToken: string,
): Promise<CognitoTokenSet> {
  const tokens = await requestTokens({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  return {
    accessToken: tokens.accessToken,
    idToken: tokens.idToken,
    refreshToken: tokens.refreshToken ?? refreshToken,
  };
}

export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  const config = getCognitoConfig();
  const response = await fetch(`https://${config.domain}/oauth2/revoke`, {
    body: new URLSearchParams({ token: refreshToken }),
    headers: tokenRequestHeaders(config.clientId, config.clientSecret),
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`Cognito revoke failed with status ${response.status}`);
  }
}

type TokenEndpointResponse = {
  access_token?: string;
  error?: string;
  error_description?: string;
  id_token?: string;
  refresh_token?: string;
};

async function requestTokens(
  body: Record<string, string>,
): Promise<CognitoTokenSet> {
  const config = getCognitoConfig();
  const response = await fetch(`https://${config.domain}/oauth2/token`, {
    body: new URLSearchParams(body),
    headers: tokenRequestHeaders(config.clientId, config.clientSecret),
    method: "POST",
  });

  const payload = (await response.json()) as TokenEndpointResponse;

  if (!response.ok || !payload.access_token) {
    const detail = payload.error_description || payload.error || response.status;
    throw new Error(`Cognito token request failed: ${detail}`);
  }

  return {
    accessToken: payload.access_token,
    idToken: payload.id_token,
    refreshToken: payload.refresh_token,
  };
}

function tokenRequestHeaders(
  clientId: string,
  clientSecret: string,
): HeadersInit {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  return {
    Authorization: `Basic ${basic}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
}

/** Maps a CognitoError code to a short, user-facing message. */
export function cognitoErrorMessage(code: string): string {
  switch (code) {
    case "UsernameExistsException":
      return "An account with that email already exists. Try logging in instead.";
    case "InvalidPasswordException":
      return "Password is too weak. Use at least 8 characters with upper and lower case, a number, and a special character.";
    case "InvalidParameterException":
      return "One of the entered values is invalid. Please review and try again.";
    case "UserNotFoundException":
      return "No account was found with that email.";
    case "NotAuthorizedException":
      return "Incorrect email or password.";
    case "UserNotConfirmedException":
      return "Please confirm your email address before signing in.";
    case "PasswordResetRequiredException":
      return "Your password must be reset before signing in.";
    case "ExpiredCodeException":
      return "That confirmation code has expired. Request a new one.";
    case "CodeMismatchException":
      return "That confirmation code is incorrect. Please try again.";
    case "TooManyFailedAttemptsException":
    case "TooManyRequestsException":
      return "Too many attempts. Please wait a moment and try again.";
    case "LimitExceededException":
      return "Too many requests. Please try again shortly.";
    case "NotInAdminGroup":
      return "That account is not a member of the organization admin group.";
    default:
      return "Something went wrong with your request. Please try again.";
  }
}
