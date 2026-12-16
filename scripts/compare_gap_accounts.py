#!/usr/bin/env python3
"""READ-ONLY: compare attributes of gap accounts vs healthy accounts."""

from __future__ import annotations

import os
import sys
from datetime import timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env, TABLE_NAME, REGION  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402


def fmt(dt) -> str:
    return dt.astimezone(timezone.utc).strftime("%b %d %H:%M:%S UTC") if dt else "?"


def main() -> int:
    load_env()
    pool_id = os.environ["COGNITO_USER_POOL_ID"].strip()
    cognito = boto3.client("cognito-idp", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))

    # collect member keys
    member_keys: set[str] = set()
    exclusive = None
    while True:
        kwargs = {
            "TableName": TABLE_NAME,
            "FilterExpression": "begins_with(#pk, :prefix)",
            "ExpressionAttributeNames": {"#pk": "PK"},
            "ExpressionAttributeValues": {":prefix": {"S": "MEMBER#"}},
            "ProjectionExpression": "PK",
        }
        if exclusive:
            kwargs["ExclusiveStartKey"] = exclusive
        page = ddb.scan(**kwargs)
        for it in page.get("Items", []):
            member_keys.add(it["PK"]["S"].removeprefix("MEMBER#").lower())
        exclusive = page.get("LastEvaluatedKey")
        if not exclusive:
            break

    healthy: list[dict] = []
    gap: list[dict] = []
    token = None
    while True:
        kwargs = {"UserPoolId": pool_id, "Limit": 60}
        if token:
            kwargs["PaginationToken"] = token
        page = cognito.list_users(**kwargs)
        for u in page.get("Users", []):
            created = u.get("UserCreateDate")
            if not created or created.timestamp() < 1783000000:  # ~Jul 2026 guard
                pass
            attrs = {a["Name"]: a["Value"] for a in u.get("Attributes", [])}
            email = (attrs.get("email", "") or "").lower()
            if not created or created.year < 2026 or created.month < 12:
                continue
            row = {
                "email": email,
                "status": u.get("UserStatus"),
                "created": created,
                "modified": u.get("UserLastModifiedDate"),
                "has_name": "name" in attrs,
                "has_verified": "email_verified" in attrs,
                "attr_names": sorted(attrs),
            }
            if email in member_keys:
                healthy.append(row)
            else:
                gap.append(row)
        token = page.get("PaginationToken")
        if not token:
            break

    def summary(rows: list[dict], label: str) -> None:
        if not rows:
            print(f"{label}: none")
            return
        with_name = sum(1 for r in rows if r["has_name"])
        with_verified = sum(1 for r in rows if r["has_verified"])
        print(f"\n{label}: {len(rows)} accounts (Dec 16+) | with name attr: {with_name} | with email_verified: {with_verified}")
        # attribute-name patterns
        patterns: dict[tuple[str, ...], int] = {}
        for r in rows:
            patterns[tuple(r["attr_names"])] = patterns.get(tuple(r["attr_names"]), 0) + 1
        for pat, n in sorted(patterns.items(), key=lambda kv: -kv[1]):
            print(f"  x{n}: {list(pat)}")
        for r in sorted(rows, key=lambda x: x["created"])[-6:]:
            print(f"    e.g. {r['email']}  {r['status']}  created={fmt(r['created'])}  modified={fmt(r['modified'])}")

    summary(healthy, "HEALTHY (has member item)")
    summary(gap, "GAP (no member item)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
