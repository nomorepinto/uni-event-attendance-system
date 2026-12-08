import assert from "node:assert/strict";
import test from "node:test";
import {
  parseMemberRegistrationInput,
  planMemberRegistration,
} from "./member-registration.ts";

test("normalizes registration fields and accepts one organization", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      full_name: "  Student Name ",
      student_id: " 2024105858 ",
      course: " CS-3 ",
      department: " CCS ",
      organization_id: " org-a ",
    }),
    {
      ok: true,
      value: {
        fullName: "Student Name",
        studentId: "2024105858",
        course: "CS-3",
        department: "CCS",
        organizationId: "org-a",
        isGuest: false,
      },
    },
  );
});

test("accepts explicit no organization and rejects a missing selection", () => {
  const requiredFields = {
    full_name: "Student Name",
    student_id: "2024105858",
    course: "CS-3",
    department: "CCS",
  };

  assert.equal(
    parseMemberRegistrationInput({
      ...requiredFields,
      organization_id: null,
    }).ok,
    true,
  );
  assert.deepEqual(parseMemberRegistrationInput(requiredFields), {
    ok: false,
    reason: "invalid",
  });
});

test("plans a new registration with no organization", () => {
  assert.deepEqual(planMemberRegistration(null, ""), {
    status: "created",
    currentOrganization: "",
    staleOrganizationIds: [],
    registrationVersion: 1,
  });
});

test("plans a new registration with one organization", () => {
  assert.deepEqual(planMemberRegistration(null, " org-a "), {
    status: "created",
    currentOrganization: "org-a",
    staleOrganizationIds: [],
    registrationVersion: 1,
  });
});

test("rejects an existing registration instead of replacing it", () => {
  assert.deepEqual(planMemberRegistration(3, "org-c"), { status: "exists" });
  assert.deepEqual(planMemberRegistration(1, "org-b"), { status: "exists" });
  assert.deepEqual(planMemberRegistration(0, ""), { status: "exists" });
});

test("accepts a guest and ignores submitted student fields", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      full_name: " Guest Name ",
      student_id: "ignored",
      course: "ignored",
      department: "ignored",
      organization_id: " org-a ",
      is_guest: true,
    }),
    {
      ok: true,
      value: {
        fullName: "Guest Name",
        studentId: "",
        course: "",
        department: "",
        organizationId: "org-a",
        isGuest: true,
      },
    },
  );
});

test("requires a real organization for guests", () => {
  assert.deepEqual(
    parseMemberRegistrationInput({
      full_name: "Guest Name",
      organization_id: null,
      is_guest: true,
    }),
    { ok: false, reason: "invalid" },
  );
  assert.deepEqual(
    parseMemberRegistrationInput({
      full_name: "Guest Name",
      organization_id: "  ",
      is_guest: true,
    }),
    { ok: false, reason: "invalid" },
  );
  assert.deepEqual(
    parseMemberRegistrationInput({
      full_name: "  ",
      organization_id: "org-a",
      is_guest: true,
    }),
    { ok: false, reason: "invalid" },
  );
});

test("guests bypass the student-number length rule", () => {
  const result = parseMemberRegistrationInput({
    full_name: "Guest Name",
    // Over-long student numbers are ignored for guests, not rejected.
    student_id: "12345678901234567890",
    organization_id: "org-a",
    is_guest: true,
  });
  assert.equal(result.ok, true);
});
