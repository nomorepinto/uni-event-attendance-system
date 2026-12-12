import "server-only";

import { CognitoJwtVerifier } from "aws-jwt-verify";
import { JwtExpiredError } from "aws-jwt-verify/error";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { refreshAccessToken, emailForUsername, type CognitoTokenSet } from "@/lib/auth/cognito";
import { getCognitoConfig } from "@/lib/auth/config";
import { getOrganizationForAccount } from "@/lib/dynamodb/organizations";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from "@/lib/auth/cookie-names";

export { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/cookie-names";

const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type UserRole = "attendee" | "organization" | "super-admin";

type CookieWriter = {
  delete: (name: string) => void;
  set: (
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      maxAge: number;
      path: string;
      sameSite: "lax";
      secure: boolean;
    },
  ) => void;
};

export type AccessVerification =
  | { status: "expired" }
  | { status: "invalid" }
  | { status: "missing" }
  | { status: "ok"; username: string; groups: string[] };

type Verifier = ReturnType<
  typeof CognitoJwtVerifier.create<{
    clientId: string;
    tokenUse: "access";
    userPoolId: string;
  }>
>;

let accessVerifier: Verifier | undefined;

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    maxAge,
    path: "/",
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
}

function getAccessVerifier(): Verifier {
  if (!accessVerifier) {
    const config = getCognitoConfig();
    // No group constraint: every confirmed user (attendees included) receives a
    // valid access token. Role is derived from the cognito:groups claim below.
    accessVerifier = CognitoJwtVerifier.create({
      clientId: config.clientId,
      tokenUse: "access",
      userPoolId: config.userPoolId,
    });
  }

  return accessVerifier;
}

export function resolveRole(groups: string[]): UserRole {
  const config = getCognitoConfig();
  if (groups.includes(config.superAdminGroup)) {
    return "super-admin";
  }
  if (groups.includes(config.adminGroup)) {
    return "organization";
  }
  return "attendee";
}

export function applyTokenCookies(
  store: CookieWriter,
  tokens: CognitoTokenSet,
): void {
  store.set(ACCESS_COOKIE, tokens.accessToken, cookieOptions(REFRESH_COOKIE_MAX_AGE));

  if (tokens.refreshToken) {
    store.set(
      REFRESH_COOKIE,
      tokens.refreshToken,
      cookieOptions(REFRESH_COOKIE_MAX_AGE),
    );
  }
}

export function clearAuthCookies(store: CookieWriter): void {
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}

export async function verifyAccessToken(
  token: string | undefined,
): Promise<AccessVerification> {
  if (!token) {
    return { status: "missing" };
  }

  try {
    const payload = (await getAccessVerifier().verify(token)) as {
      "cognito:groups"?: unknown;
      email?: unknown;
      username?: unknown;
    };
    const rawGroups = payload["cognito:groups"];
    const groups = Array.isArray(rawGroups)
      ? rawGroups.filter((group): group is string => typeof group === "string")
      : [];
    // The pool signs users in with email, so its stored user name — and the
    // `username` claim — is a generated UUID. The app keys member items and
    // assigned_email by the lower-cased address, so resolve it here rather than
    // at each call site: prefer the token's email claim, then ask Cognito.
    const claimedEmail =
      typeof payload.email === "string" && payload.email.includes("@")
        ? payload.email
        : "";
    const claimedUsername =
      typeof payload.username === "string" ? payload.username : "";
    const identity = claimedEmail || (await emailForUsername(claimedUsername));
    const username = identity.trim().toLocaleLowerCase("en-US");

    if (!username) {
      // Without an address there is no MEMBER# key to read or write. Surfacing
      // it keeps a broken session from looking like an unregistered attendee.
      console.error(
        "Authenticated session has no resolvable email for user name",
        claimedUsername,
      );
    }

    return { status: "ok", username, groups };
  } catch (error) {
    if (error instanceof JwtExpiredError) {
      return { status: "expired" };
    }

    return { status: "invalid" };
  }
}

export async function verifyAccessCookie(): Promise<AccessVerification> {
  const cookieStore = await cookies();
  return verifyAccessToken(cookieStore.get(ACCESS_COOKIE)?.value);
}

export async function persistRefreshedSession(): Promise<AccessVerification> {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;

  if (!refreshToken) {
    return { status: "missing" };
  }

  try {
    const tokens = await refreshAccessToken(refreshToken);
    const verified = await verifyAccessToken(tokens.accessToken);

    if (verified.status !== "ok") {
      return verified;
    }

    applyTokenCookies(cookieStore, tokens);
    return verified;
  } catch (error) {
    console.error("Failed to refresh Cognito session:", error);
    return { status: "invalid" };
  }
}

export type Session =
  | { status: "anonymous" }
  | {
      status: "authenticated";
      username: string;
      groups: string[];
      role: UserRole;
    };

/**
 * Reads the current session for a page without redirecting. Used by `/` to
 * decide between the concert landing and the attendee ticket.
 */
export async function getSession(): Promise<Session> {
  let verified = await verifyAccessCookie();

  if (verified.status === "expired" || verified.status === "missing") {
    verified = await persistRefreshedSession();
  }

  if (verified.status !== "ok") {
    return { status: "anonymous" };
  }

  return {
    status: "authenticated",
    username: verified.username,
    groups: verified.groups,
    role: resolveRole(verified.groups),
  };
}

/**
 * Returns an ok verification for an authenticated admin/super-admin, or
 * redirects the browser (to a silent refresh, or the landing page to sign in).
 */
async function authenticateAdmin(returnPath: string): Promise<
  Extract<AccessVerification, { status: "ok" }>
> {
  const verified = await verifyAccessCookie();

  if (verified.status === "ok") {
    return verified;
  }

  const cookieStore = await cookies();
  const canRefresh =
    Boolean(cookieStore.get(REFRESH_COOKIE)?.value) &&
    (verified.status === "expired" || verified.status === "missing");

  if (canRefresh) {
    redirect(`/api/auth/refresh?next=${encodeURIComponent(returnPath)}`);
  }

  redirect("/");
}

/**
 * Guards an admin-capable page and returns the resolved role plus the
 * organization the account is locked to (null for super-admins, and for
 * organization accounts that have no assignment yet).
 */
export async function getAdminContext(returnPath: string): Promise<{
  role: Exclude<UserRole, "attendee">;
  username: string;
  organizationId: string | null;
}> {
  const verified = await authenticateAdmin(returnPath);
  const role = resolveRole(verified.groups);

  if (role === "attendee") {
    redirect("/forbidden");
  }

  if (role === "super-admin") {
    return { role: "super-admin", username: verified.username, organizationId: null };
  }

  const organization = await getOrganizationForAccount(verified.username);
  return {
    role: "organization",
    username: verified.username,
    organizationId: organization?.value ?? null,
  };
}

export async function requireSuperAdminPage(returnPath: string): Promise<void> {
  const verified = await authenticateAdmin(returnPath);

  if (resolveRole(verified.groups) !== "super-admin") {
    redirect("/forbidden");
  }
}

export type OrgScope =
  | { role: "super-admin"; organizationId: null }
  | { role: "organization"; organizationId: string };

/**
 * API guard for organization-scoped endpoints. Super-admins are unrestricted;
 * organization admins are pinned to their assigned organization. Attendees and
 * unassigned org accounts are rejected.
 */
export async function requireOrganizationScope(): Promise<
  { unauthorized: NextResponse } | { scope: OrgScope; username: string }
> {
  let verified = await verifyAccessCookie();

  if (verified.status === "expired" || verified.status === "missing") {
    verified = await persistRefreshedSession();
  }

  if (verified.status !== "ok") {
    return {
      unauthorized: NextResponse.json(
        { error: "Unauthorized" },
        { status: verified.status === "invalid" ? 401 : 401 },
      ),
    };
  }

  const role = resolveRole(verified.groups);

  if (role === "super-admin") {
    return { scope: { role: "super-admin", organizationId: null }, username: verified.username };
  }

  if (role === "attendee") {
    return {
      unauthorized: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  const organization = await getOrganizationForAccount(verified.username);

  if (!organization) {
    return {
      unauthorized: NextResponse.json(
        { error: "No organization is assigned to this account" },
        { status: 403 },
      ),
    };
  }

  return {
    scope: { role: "organization", organizationId: organization.value },
    username: verified.username,
  };
}

/** API guard requiring a super-admin. */
export async function requireSuperAdminApi(): Promise<NextResponse | null> {
  let verified = await verifyAccessCookie();

  if (verified.status === "expired" || verified.status === "missing") {
    verified = await persistRefreshedSession();
  }

  if (verified.status === "ok" && resolveRole(verified.groups) === "super-admin") {
    return null;
  }

  if (verified.status === "ok") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/**
 * API guard requiring either admin tier. Attendees authenticate, so they get a
 * 403 rather than the 401 reserved for an unusable session.
 */
export async function requireAdminApi(): Promise<NextResponse | null> {
  let verified = await verifyAccessCookie();

  if (verified.status === "expired" || verified.status === "missing") {
    verified = await persistRefreshedSession();
  }

  if (verified.status === "ok" && resolveRole(verified.groups) !== "attendee") {
    return null;
  }

  if (verified.status === "ok") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
