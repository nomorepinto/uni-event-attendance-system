#!/usr/bin/env python3
"""READ-ONLY: profile what MEMBER# items actually landed, to see failed/partial
re-register saves.

Two write surfaces create MEMBER# items:
  - registerMember (normal sign-up): TransactWrite Put, ALWAYS sets
    current_organization="" .
  - upsertMemberProfile (re-register page): Update, does NOT write
    current_organization, registration_version, or (for a fresh item) leaves a
    sparse item. So an item MISSING current_organization was made by the
    re-register path.

Reports:
  * items by whether current_organization attribute is present (re-register vs
    normal), and among re-register items how many are still missing a required
    profile field (full_name / student_id / course) -> incomplete saves
  * student_id length distribution (flags 10-char truncation from maxLength=10)
  * items with empty email or email that is not the key suffix (casing drift)
"""
from __future__ import annotations

import os
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env, TABLE_NAME, REGION  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402


def s(item, key):
    v = item.get(key)
    return v.get("S", "") if isinstance(v, dict) else ""


def main() -> int:
    load_env()
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))

    total = 0
    has_org = 0
    re_register_items = 0
    incomplete_re_register = 0
    empty_field_counts = Counter()
    sid_len = Counter()
    email_mismatch = 0
    samples_incomplete = []

    exclusive = None
    while True:
        kwargs = {
            "TableName": TABLE_NAME,
            "FilterExpression": "begins_with(#pk, :prefix)",
            "ExpressionAttributeNames": {"#pk": "PK"},
            "ExpressionAttributeValues": {":prefix": {"S": "MEMBER#"}},
        }
        if exclusive:
            kwargs["ExclusiveStartKey"] = exclusive
        page = ddb.scan(**kwargs)
        for it in page.get("Items", []):
            total += 1
            key_email = s(it, "PK").removeprefix("MEMBER#")
            cur_org_present = "current_organization" in it
            if cur_org_present:
                has_org += 1
            else:
                re_register_items += 1
                missing = [f for f in ("full_name", "student_id", "course") if not s(it, f).strip()]
                if missing:
                    incomplete_re_register += 1
                    for f in missing:
                        empty_field_counts[f] += 1
                    if len(samples_incomplete) < 15:
                        samples_incomplete.append((key_email, missing))
            sid = s(it, "student_id")
            sid_len[min(len(sid), 12)] += 1
            if s(it, "email").lower() != key_email.lower() and s(it, "email"):
                email_mismatch += 1
        exclusive = page.get("LastEvaluatedKey")
        if not exclusive:
            break

    print(f"Total MEMBER# items scanned: {total}")
    print(f"  with current_organization (normal sign-up path): {has_org}")
    print(f"  WITHOUT current_organization (re-register path): {re_register_items}")
    print(f"    -> of those, missing a required field (incomplete save): {incomplete_re_register}")
    print(f"    -> empty-field breakdown: {dict(empty_field_counts)}")
    print(f"  email attribute != key suffix (casing drift): {email_mismatch}")
    print("\nstudent_id length distribution (len -> count), 10 = maxLength cap:")
    for length in sorted(sid_len):
        print(f"  {length:>3}: {sid_len[length]}")
    if samples_incomplete:
        print("\nsample incomplete re-register items:")
        for email, missing in samples_incomplete:
            print(f"  {email}  missing={missing}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
