import "dotenv/config";
import fs from "node:fs";
import { ScanCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";

const client = new DynamoDBClient({});
const TableName = process.env.DYNAMODB_TABLE_NAME;

// --- helpers to unwrap DynamoDB AttributeValue shapes ---
const str = (v) => (v == null ? "" : v.S ?? (v.N != null ? String(v.N) : ""));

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

// --- org id -> name map ---
const orgItems = await scan("ORGANIZATION#");
const orgNameById = new Map();
for (const o of orgItems) {
  const pk = str(o.PK); // ORGANIZATION#uuid
  const id = pk.startsWith("ORGANIZATION#") ? pk.slice("ORGANIZATION#".length) : pk;
  orgNameById.set(id, str(o.org_name));
  orgNameById.set(pk, str(o.org_name)); // also key by full prefix
}

// --- members ---
const members = await scan("MEMBER#");

const esc = (s) => {
  const v = s ?? "";
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

const header = ["Name", "Email", "Student Number", "Department", "Organization"];
const rows = members.map((m) => {
  const email = str(m.email);
  const orgRaw = str(m.current_organization);
  const orgName = orgRaw ? orgNameById.get(orgRaw) || orgRaw : "";
  return [
    str(m.full_name),
    email,
    str(m.student_id),
    str(m.department),
    orgName,
  ];
});

// sort by name for readability
rows.sort((a, b) => a[0].localeCompare(b[0]));

const csv = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
const out = new URL("../members-export.csv", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
fs.writeFileSync(out, csv, "utf8");

console.log(`members: ${rows.length}`);
console.log(`organizations resolved: ${orgNameById.size / 2}`);
console.log(`written: ${out}`);
await client.destroy();
