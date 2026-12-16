import assert from "node:assert/strict";
import test from "node:test";
import {
  MEMBER_EXPORT_COLUMNS,
  buildMembersCsv,
  type MemberExportRow,
} from "./member-export.ts";

const row = (overrides: Partial<MemberExportRow> = {}): MemberExportRow => ({
  full_name: "Dela Cruz, Juan",
  student_id: "2024105858",
  email: "juan.delacruz@mymail.mapua.edu.ph",
  course: "BSIT 3",
  department: "Makati",
  organization: "Arcus",
  ...overrides,
});

test("writes the header even when there are no registrants", () => {
  assert.equal(
    buildMembersCsv([]),
    `${MEMBER_EXPORT_COLUMNS.join(",")}\r\n`,
  );
});

test("writes one comma-separated line per registrant", () => {
  const csv = buildMembersCsv([
    row(),
    row({
      full_name: "Nakpil, Maria",
      student_id: "2024105900",
      email: "maria.nakpil@mymail.mapua.edu.ph",
    }),
  ]);
  const lines = csv.trimEnd().split("\r\n");

  assert.equal(lines.length, 3);
  assert.equal(
    lines[1],
    '"Dela Cruz, Juan",2024105858,juan.delacruz@mymail.mapua.edu.ph,BSIT 3,Makati,Arcus',
  );
});

test("quotes cells containing commas, quotes or newlines", () => {
  const csv = buildMembersCsv([
    row({ full_name: 'Reyes, "Joy" A.', course: "BS\nCS 2" }),
  ]);

  assert.ok(csv.includes('"Reyes, ""Joy"" A."'));
  assert.ok(csv.includes('"BS\nCS 2"'));
});

test("keeps every row at the header's column count", () => {
  const csv = buildMembersCsv([
    row(),
    row({ full_name: "Smith, Jane", organization: "One, Two" }),
    row({ full_name: "", student_id: "", course: "", department: "", organization: "" }),
  ]);

  for (const line of parseCsvLines(csv)) {
    assert.equal(line.length, MEMBER_EXPORT_COLUMNS.length);
  }
});

/**
 * Minimal RFC-4180 reader used only to prove the writer round-trips: quoted
 * cells may contain commas and newlines, so splitting on "\n" is not enough.
 */
function parseCsvLines(csv: string): string[][] {
  const rows: string[][] = [];
  let cell = "";
  let current: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];

    if (inQuotes) {
      if (char === '"') {
        if (csv[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      current.push(cell);
      cell = "";
    } else if (char === "\r") {
      // Paired with the following "\n"; skipped on its own.
    } else if (char === "\n") {
      current.push(cell);
      rows.push(current);
      current = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (cell || current.length > 0) {
    current.push(cell);
    rows.push(current);
  }

  return rows;
}
