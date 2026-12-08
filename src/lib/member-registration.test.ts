import assert from "node:assert/strict";
import test from "node:test";
import {
  isPasswordStrong,
  parseMemberRegistrationInput,
} from "./member-registration.ts";

test("normalizes registration fields and lowercases the email", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "  Juan.DelaCruz@MMDC.MCL.EDU.PH ",
      full_name: " Student Name ",
      student_id: " 2024105858 ",
      program_year: " BSIT – 3rd Year ",
      department: " SBIT ",
    }),
    {
      ok: true,
      value: {
        email: "juan.delacruz@mmdc.mcl.edu.ph",
        fullName: "Student Name",
        studentId: "2024105858",
        programYear: "BSIT – 3rd Year",
        department: "SBIT",
      },
    },
  );
});

test("department is optional but the other fields are required", () => {
  assert.equal(
    parseMemberRegistrationInput({
      email: "juan@mmdc.edu.ph",
      full_name: "Student Name",
      student_id: "2024105858",
      program_year: "BSIT – 3rd Year",
    }).ok,
    true,
  );

  for (const missing of ["email", "full_name", "student_id", "program_year"]) {
    assert.deepEqual(
      parseMemberRegistrationInput({
        email: "juan@mmdc.edu.ph",
        full_name: "Student Name",
        student_id: "2024105858",
        program_year: "BSIT – 3rd Year",
        [missing]: "",
      }),
      { ok: false, reason: missing === "email" ? "invalid-email" : "invalid" },
    );
  }
});

test("rejects an over-long student number", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "juan@mmdc.edu.ph",
      full_name: "Student Name",
      student_id: "12345678901",
      program_year: "BSIT – 3rd Year",
    }),
    { ok: false, reason: "student-number-too-long" },
  );
});

test("rejects a malformed email", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "not-an-email",
      full_name: "Student Name",
      student_id: "2024105858",
      program_year: "BSIT – 3rd Year",
    }),
    { ok: false, reason: "invalid-email" },
  );
});

test("password policy requires length and all character classes", () => {
  assert.equal(isPasswordStrong("Sh1!"), false);
  assert.equal(isPasswordStrong("alllowercase1!"), false);
  assert.equal(isPasswordStrong("ALLUPPERCASE1!"), false);
  assert.equal(isPasswordStrong("NoNumbers!!"), false);
  assert.equal(isPasswordStrong("NoSpecial1A"), false);
  assert.equal(isPasswordStrong("Str0ng!Pass"), true);
});
