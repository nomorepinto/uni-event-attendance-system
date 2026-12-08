export interface Member {
  PK: string;
  SK: string;
  // Cognito username (the sign-up email); also the QR payload.
  email: string;
  full_name: string;
  // The real student number, now a plain attribute rather than the item key.
  student_id: string;
  // Program & year (stored in the legacy `course` attribute).
  course: string;
  department: string;
  current_organization: string;
  registration_version: number;
}
