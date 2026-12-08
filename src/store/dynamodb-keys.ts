export const EVENT_GSI1PK = "EVENT";
export const ORGANIZATION_GSI3PK = "ORGANIZATION";

// The member PK/SK is now keyed by the Cognito username (the sign-up email)
// rather than the student number. The student number lives on the item as a
// plain attribute and the QR payload encodes the Cognito username.
export function memberItemKey(username: string): string {
  const value = username.trim();
  return value.startsWith("MEMBER#") ? value : `MEMBER#${value}`;
}

export function usernameFromMemberKey(key: string): string {
  const value = key.trim();
  return value.startsWith("MEMBER#") ? value.slice("MEMBER#".length) : value;
}

export function organizationItemKey(uuid: string): string {
  const value = uuid.trim();
  return value.startsWith("ORGANIZATION#")
    ? value
    : `ORGANIZATION#${value}`;
}

export function organizationIdFromKey(key: string): string {
  const value = key.trim();
  return value.startsWith("ORGANIZATION#")
    ? value.slice("ORGANIZATION#".length)
    : value;
}

export function eventItemKey(uuid: string): string {
  const value = uuid.trim();
  return value.startsWith("EVENT#") ? value : `EVENT#${value}`;
}
