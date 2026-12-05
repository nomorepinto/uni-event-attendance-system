export const MAX_STUDENT_NUMBER_LENGTH = 10;

// Guest members are keyed by a server-generated crypto UUID instead of a
// student number; the same UUID is imprinted in their QR code.
const GUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isGuestMemberId(value: string): boolean {
  return GUEST_ID_PATTERN.test(value.trim());
}
