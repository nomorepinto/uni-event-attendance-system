import assert from "node:assert/strict";
import test from "node:test";
import {
  clampMemberPageIndex,
  memberPageCount,
  parseRegisteredMembers,
  sliceMemberPage,
} from "./members.ts";

const row = (studentId: string) => ({
  full_name: `Student ${studentId}`,
  student_id: studentId,
  email: `${studentId}@mymail.mapua.edu.ph`,
});

test("accepts a matching count and keeps only the list columns", () => {
  assert.deepEqual(
    parseRegisteredMembers({
      count: 1,
      members: [{ ...row("2024105858"), PK: "MEMBER#2024105858" }],
    }),
    { count: 1, members: [row("2024105858")] },
  );
});

test("rejects a payload whose count disagrees with its rows", () => {
  assert.throws(
    () => parseRegisteredMembers({ count: 2, members: [row("2024105858")] }),
    /invalid member data/,
  );
});

test("rejects rows that are missing a column or are not a list", () => {
  assert.throws(
    () =>
      parseRegisteredMembers({
        count: 1,
        members: [{ full_name: "No Email", student_id: "2024105858" }],
      }),
    /invalid member data/,
  );
  assert.throws(
    () => parseRegisteredMembers({ count: 0, members: { ...row("x") } }),
    /invalid member data/,
  );
});

test("rejects a column that is present but not a string", () => {
  assert.throws(
    () =>
      parseRegisteredMembers({
        count: 1,
        members: [{ ...row("2024105858"), full_name: null }],
      }),
    /invalid member data/,
  );
});

test("pages an empty list as one page with no rows", () => {
  assert.equal(memberPageCount(0), 1);
  assert.deepEqual(sliceMemberPage([], 0), []);
});

test("splits rows into full pages and a partial last page", () => {
  const rows = Array.from({ length: 26 }, (_, index) =>
    row(String(index + 1).padStart(2, "0")),
  );

  assert.equal(memberPageCount(rows.length), 2);
  assert.equal(sliceMemberPage(rows, 0).length, 25);
  assert.deepEqual(
    sliceMemberPage(rows, 1).map((member) => member.student_id),
    ["26"],
  );
});

test("clamps a stale page index when a reload shrinks the list", () => {
  assert.equal(clampMemberPageIndex(4, 2), 1);
  assert.equal(clampMemberPageIndex(-1, 2), 0);
  assert.deepEqual(
    sliceMemberPage(
      Array.from({ length: 26 }, (_, index) => row(String(index))),
      9,
    ).map((member) => member.student_id),
    ["25"],
  );
});
