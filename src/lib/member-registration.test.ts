import assert from "node:assert/strict";
import test from "node:test";
import {
  isPasswordStrong,
  parseMemberRegistrationInput,
} from "./member-registration.ts";

test("normalizes registration fields and lowercases the email", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "  Juan.DelaCruz@MYMAIL.MAPUA.EDU.PH ",
      full_name: " Student Name ",
      student_id: " 2024105858 ",
      program_year: " CS - 3 ",
      department: " SBIT ",
    }),
    {
      ok: true,
      value: {
        email: "juan.delacruz@mymail.mapua.edu.ph",
        fullName: "Student Name",
        studentId: "2024105858",
        programYear: "CS - 3",
        department: "SBIT",
      },
    },
  );
});

test("department is optional but the other fields are required", () => {
  assert.equal(
    parseMemberRegistrationInput({
      email: "juan@mymail.mapua.edu.ph",
      full_name: "Student Name",
      student_id: "2024105858",
      program_year: "CS - 3",
    }).ok,
    true,
  );

  for (const missing of ["email", "full_name", "student_id", "program_year"]) {
    assert.deepEqual(
      parseMemberRegistrationInput({
        email: "juan@mymail.mapua.edu.ph",
        full_name: "Student Name",
        student_id: "2024105858",
        program_year: "CS - 3",
        [missing]: "",
      }),
      { ok: false, reason: missing === "email" ? "invalid-email" : "invalid" },
    );
  }
});

test("rejects an over-long student number", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "juan@mymail.mapua.edu.ph",
      full_name: "Student Name",
      student_id: "12345678901",
      program_year: "CS - 3",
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

test("rejects an email outside the Mapúa domains", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      email: "juan.delacruz@gmail.com",
      full_name: "Student Name",
      student_id: "2024105858",
      program_year: "CS - 3",
    }),
    { ok: false, reason: "non-mapua-email" },
  );

  // The staff domain @mapua.edu.ph is also accepted.
  assert.equal(
    parseMemberRegistrationInput({
      email: "juan.delacruz@mapua.edu.ph",
      full_name: "Student Name",
      student_id: "2024105858",
      program_year: "CS - 3",
    }).ok,
    true,
  );
});

test("profile completion skips the domain rule but keeps the field rules", () => {
  // The email comes from the session on /api/member/profile, so a non-Mapúa
  // account can still save re-entered student details.
  assert.deepEqual(
    parseMemberRegistrationInput(
      {
        email: "juan.delacruz@gmail.com",
        full_name: "Student Name",
        student_id: "2024105858",
        program_year: "CS - 3",
      },
      { enforceMapuaDomain: false },
    ),
    {
      ok: true,
      value: {
        email: "juan.delacruz@gmail.com",
        fullName: "Student Name",
        studentId: "2024105858",
        programYear: "CS - 3",
        department: "",
      },
    },
  );

  assert.deepEqual(
    parseMemberRegistrationInput(
      {
        email: "juan.delacruz@gmail.com",
        full_name: "Student Name",
        student_id: "",
        program_year: "CS - 3",
      },
      { enforceMapuaDomain: false },
    ),
    { ok: false, reason: "invalid" },
  );

  assert.deepEqual(
    parseMemberRegistrationInput(
      { email: "not-an-email", full_name: "Student Name" },
      { enforceMapuaDomain: false },
    ),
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
