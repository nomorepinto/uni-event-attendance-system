/**
 * One row of the registrant CSV export. `organization` is the resolved
 * organization name rather than the stored UUID so the file reads on its own,
 * without a second lookup against the registry.
 */
export type MemberExportRow = {
  full_name: string;
  student_id: string;
  email: string;
  course: string;
  department: string;
  organization: string;
};

/** Column order of the export. Mirrors the labels used across the roster UI. */
export const MEMBER_EXPORT_COLUMNS = [
  "Name",
  "Student Number",
  "Email",
  "Program Year",
  "Department",
  "Organization",
] as const;

/**
 * Serializes the roster to CSV text. Lines are CRLF-terminated like the
 * check-in export so spreadsheet apps read the header as a header.
 */
export function buildMembersCsv(rows: MemberExportRow[]): string {
  const lines = [MEMBER_EXPORT_COLUMNS.join(","), ...rows.map(toCsvLine)];
  return `${lines.join("\r\n")}\r\n`;
}

function toCsvLine(row: MemberExportRow): string {
  return [
    row.full_name,
    row.student_id,
    row.email,
    row.course,
    row.department,
    row.organization,
  ]
    .map(csvEscape)
    .join(",");
}

function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
