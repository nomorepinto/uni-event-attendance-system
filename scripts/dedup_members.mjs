import "dotenv/config";
import fs from "node:fs";
import { ScanCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";

const client = new DynamoDBClient({});
const TableName = process.env.DYNAMODB_TABLE_NAME;
const str = (v) => (v == null ? "" : v.S ?? (v.N != null ? String(v.N) : ""));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function scan(prefix) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await client.send(
      new ScanCommand({
        TableName,
        FilterExpression: "begins_with(#pk, :prefix)",
        ExpressionAttributeNames: { "#pk": "PK" },
        ExpressionAttributeValues: { ":prefix": { S: prefix } },
        ExclusiveStartKey,
      })
    );
    for (const it of res.Items ?? []) items.push(it);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

// ---- org id -> name ----
const orgNameById = new Map();
for (const o of await scan("ORGANIZATION#")) {
  const pk = str(o.PK);
  const id = pk.startsWith("ORGANIZATION#") ? pk.slice("ORGANIZATION#".length) : pk;
  const name = str(o.org_name);
  orgNameById.set(id, name);
  orgNameById.set(pk, name);
}

// ---- build member records ----
const recs = (await scan("MEMBER#")).map((m, i) => {
  const rawEmail = str(m.email).trim();
  const email = rawEmail && rawEmail.includes("@") ? rawEmail.toLowerCase() : "";
  const rawStudent = str(m.student_id).trim();
  const student = rawStudent && !UUID_RE.test(rawStudent) ? rawStudent : ""; // UUID = no real student #
  const dept = str(m.department).trim();
  const orgRaw = str(m.current_organization).trim();
  const org = orgRaw ? orgNameById.get(orgRaw) || orgRaw : "";
  return { idx: i, name: str(m.full_name).trim(), email, student, dept, org };
});

// ---- normalisation ----
// Name key: lowercase, drop punctuation, strip single-letter middle initials,
// collapse whitespace -> "Casey Bernice V. Castillo" == "Casey Bernice Castillo".
const nameKey = (n) =>
  n
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1)
    .join(" ");

// ---- union-find ----
const parent = recs.map((_, i) => i);
const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
const union = (a, b) => {
  const ra = find(a);
  const rb = find(b);
  if (ra !== rb) parent[rb] = ra;
};

// 1) link by email; 2) link by real student number.
const byEmail = new Map();
const byStudent = new Map();
for (const r of recs) {
  if (r.email) {
    if (byEmail.has(r.email)) union(byEmail.get(r.email), r.idx);
    else byEmail.set(r.email, r.idx);
  }
  if (r.student) {
    if (byStudent.has(r.student)) union(byStudent.get(r.student), r.idx);
    else byStudent.set(r.student, r.idx);
  }
}

// 3) link by name — but ONLY within a name bucket that does not contain two
//    distinct real student numbers (those would be different people).
const byName = new Map();
for (const r of recs) {
  const k = nameKey(r.name);
  if (!k) continue;
  (byName.get(k) || byName.set(k, []).get(k)).push(r);
}
for (const bucket of byName.values()) {
  const students = new Set(bucket.filter((r) => r.student).map((r) => r.student));
  if (students.size > 1) continue; // ambiguous -> leave them separate
  for (let i = 1; i < bucket.length; i += 1) union(bucket[0].idx, bucket[i].idx);
}

// ---- pick the version with the most fields filled ----
const filled = (r) => [r.name, r.email, r.student, r.dept, r.org].filter(Boolean).length;
const rank = (r) => filled(r) * 100 + (r.student ? 10 : 0) + (r.email ? 5 : 0) + r.name.length;

const groups = new Map();
for (const r of recs) {
  const root = find(r.idx);
  const g = groups.get(root) || [];
  g.push(r);
  groups.set(root, g);
}

const esc = (v = "") => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const rows = [...groups.values()].map((g) => {
  const winner = g.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  const dupes = g.length - 1;
  const altEmails = [...new Set(g.map((r) => r.email).filter((e) => e && e !== winner.email))];
  const altStudents = [...new Set(g.map((r) => r.student).filter((s) => s && s !== winner.student))];
  const mergedFrom = dupes
    ? `${g.length} records | alt emails: ${altEmails.join(", ") || "-"} | alt student #: ${altStudents.join(", ") || "-"}`
    : "";
  const missing = [];
  if (!winner.email) missing.push("Email");
  if (!winner.student) missing.push("Student Number");
  if (!winner.dept) missing.push("Department");
  const status = missing.length ? `⚠ Incomplete: missing ${missing.join(", ")}` : "OK";
  return [winner.name, winner.email, winner.student, winner.dept, winner.org, String(dupes), mergedFrom, status];
});
rows.sort((a, b) => a[0].localeCompare(b[0]));

const header = [
  "Name", "Email", "Student Number", "Department", "Organization",
  "Duplicates Merged", "Merge Detail", "Status",
];
const csv = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
const out = new URL("../members-dedup.csv", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
fs.writeFileSync(out, "\uFEFF" + csv, "utf8");

const dupGroups = rows.filter((r) => Number(r[5]) > 0).length;
const collapsed = recs.length - rows.length;
console.log(`raw member items:  ${recs.length}`);
console.log(`after dedup:       ${rows.length}`);
console.log(`groups merged:     ${dupGroups} (collapsed ${collapsed} extra rows)`);
console.log(`written: ${out}`);
await client.destroy();
