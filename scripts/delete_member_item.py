#!/usr/bin/env python3
"""Delete ONE member identity item by email (PK = MEMBER#<lowercased email>).

Usage: python scripts/delete_member_item.py <email>

Prints the item that exists (email, full_name, student_id) so the operator can
confirm identity, then deletes it and verifies it is gone. Touches only the
single resolved key.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env, TABLE_NAME, REGION  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402


def s(item, key):
    v = item.get(key)
    return v.get("S", "") if isinstance(v, dict) else ""


def main(argv: list[str]) -> int:
    if len(argv) != 2 or "@" not in argv[1]:
        print("usage: delete_member_item.py <email>")
        return 2

    email = argv[1].strip().lower()
    key = f"MEMBER#{email}"

    load_env()
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))

    existing = ddb.get_item(TableName=TABLE_NAME, Key={"PK": {"S": key}, "SK": {"S": key}}).get("Item")
    if not existing:
        print(f"No item at {key} - nothing to delete.")
        return 0

    print(f"Found item at {key}:")
    print(f"  email       = {s(existing, 'email')}")
    print(f"  full_name   = {s(existing, 'full_name')}")
    print(f"  student_id  = {s(existing, 'student_id')}")
    print(f"  course      = {s(existing, 'course')}")

    ddb.delete_item(TableName=TABLE_NAME, Key={"PK": {"S": key}, "SK": {"S": key}})

    after = ddb.get_item(TableName=TABLE_NAME, Key={"PK": {"S": key}, "SK": {"S": key}}).get("Item")
    if after:
        print("WARNING: item still present after delete.")
        return 1

    print(f"Deleted {key} and confirmed it is gone.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
