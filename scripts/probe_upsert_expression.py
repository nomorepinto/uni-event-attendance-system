#!/usr/bin/env python3
"""READ-ONLY / NON-MUTATING: does upsertMemberProfile's UpdateExpression actually
get rejected by DynamoDB for setting the key attributes?

Reproduces the EXACT UpdateExpression from src/lib/dynamodb/members.ts
(upsertMemberProfile) against a probe key that does not exist, guarded by
ConditionExpression "attribute_exists(PK)" so nothing can ever be written.

Interpretation:
  ValidationException            -> SETting PK/SK is illegal -> re-register write
                                    ALWAYS throws (root cause).
  ConditionalCheckFailedException -> expression is legal & authz passed; the write
                                    was blocked only by the condition (no item
                                    exists), so upsert itself is fine.
  AccessDeniedException          -> UpdateItem denied for this identity.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env, TABLE_NAME, REGION  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402


def main() -> int:
    load_env()
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 3}))
    key = "MEMBER#__permission_probe__"
    try:
        ddb.update_item(
            TableName=TABLE_NAME,
            Key={"PK": {"S": key}, "SK": {"S": key}},
            UpdateExpression=(
                "SET PK = :pk, SK = :pk, email = :email, full_name = :full_name, "
                "student_id = :student_id, course = :course, department = :department, "
                "registration_version = :version"
            ),
            ExpressionAttributeValues={
                ":pk": {"S": key},
                ":email": {"S": key.removeprefix("MEMBER#")},
                ":full_name": {"S": "probe"},
                ":student_id": {"S": "0"},
                ":course": {"S": "probe"},
                ":department": {"S": "probe"},
                ":version": {"N": "1"},
            },
            ConditionExpression="attribute_exists(PK)",
        )
        print("Unexpected success with NO error (expression legal and item existed?!) - investigate")
    except Exception as exc:  # noqa: BLE001
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", type(exc).__name__)
        msg = getattr(exc, "response", {}).get("Error", {}).get("Message", str(exc))
        print(f"UpdateItem -> {code}")
        print(f"Message    -> {msg}")
        if code == "ValidationException":
            print("\n=> ROOT CAUSE CONFIRMED: SET of key attributes (PK/SK) is illegal;")
            print("   upsertMemberProfile throws on every call -> generic 500 'Failed to save'.")
        elif code == "ConditionalCheckFailedException":
            print("\n=> Expression is legal; upsert would work. Look elsewhere (auth/transient).")
        elif code == "AccessDeniedException":
            print("\n=> UpdateItem is DENIED for this identity.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
