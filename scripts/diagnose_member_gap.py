#!/usr/bin/env python3
"""READ-ONLY diagnostic: Cognito accounts vs DynamoDB MEMBER# items.

Answers: are there attendee accounts that can log in but have no member item
(the "sent to re-register despite registering" symptom), and what does the
recent-registration window look like?

Usage:  python scripts/diagnose_member_gap.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

try:
    import boto3
    from botocore.config import Config
except ImportError:
    print("boto3 is required. pip install boto3", file=sys.stderr)
    raise SystemExit(2)

TABLE_NAME = "arcus-qr-event-logger"
REGION = "ap-southeast-1"


def load_env() -> None:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.exists():
        return
    for raw in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip("'\"")
        if key:
            os.environ.setdefault(key, value)


def main() -> int:
    load_env()
    pool_id = os.getenv("COGNITO_USER_POOL_ID", "").strip()
    if not pool_id:
        print("COGNITO_USER_POOL_ID missing", file=sys.stderr)
        return 2

    session = boto3.Session(region_name=REGION)
    cognito = session.client(
        "cognito-idp", config=Config(retries={"max_attempts": 10, "mode": "adaptive"})
    )
    ddb = session.client(
        "dynamodb", config=Config(retries={"max_attempts": 10, "mode": "adaptive"})
    )

    # --- 1. Every Cognito account: email, status, creation date -------------
    users = []
    token = None
    while True:
        kwargs = {"UserPoolId": pool_id, "Limit": 60}
        if token:
            kwargs["PaginationToken"] = token
        page = cognito.list_users(**kwargs)
        for u in page.get("Users", []):
            attrs = {a["Name"]: a["Value"] for a in u.get("Attributes", [])}
            users.append(
                {
                    "username": u.get("Username", ""),
                    "email": (attrs.get("email", "") or "").lower(),
                    "status": u.get("UserStatus", ""),
                    "created": u.get("UserCreateDate"),
                }
            )
        token = page.get("PaginationToken")
        if not token:
            break

    print(f"Cognito accounts total : {len(users)}")
    by_status: dict[str, int] = {}
    for u in users:
        by_status[u["status"]] = by_status.get(u["status"], 0) + 1
    print(f"By status               : {by_status}")

    # --- 2. Every MEMBER# identity item in the table ------------------------
    member_keys: set[str] = set()
    exclusive = None
    while True:
        kwargs = {
            "TableName": TABLE_NAME,
            "FilterExpression": "begins_with(#pk, :prefix)",
            "ExpressionAttributeNames": {"#pk": "PK"},
            "ExpressionAttributeValues": {":prefix": {"S": "MEMBER#"}},
            "ProjectionExpression": "PK, email, student_id, full_name",
        }
        if exclusive:
            kwargs["ExclusiveStartKey"] = exclusive
        page = ddb.scan(**kwargs)
        for it in page.get("Items", []):
            pk = it.get("PK", {}).get("S", "")
            member_keys.add(pk.removeprefix("MEMBER#").lower())
        exclusive = page.get("LastEvaluatedKey")
        if not exclusive:
            break

    print(f"MEMBER# items total     : {len(member_keys)}")

    # --- 3. Accounts that can sign in but have NO member item ---------------
    gaps = [
        u
        for u in users
        if u["email"] and u["status"] == "CONFIRMED" and u["email"] not in member_keys
    ]
    print(f"\nCONFIRMED accounts with no MEMBER# item: {len(gaps)}")
    for u in sorted(gaps, key=lambda x: x["created"] or 0)[-40:]:
        print(f"  {u['created'].strftime('%m-%d %H:%M') if u['created'] else '?'}  {u['email']}")

    nonconfirmed_gap = [
        u
        for u in users
        if u["email"] and u["status"] != "CONFIRMED" and u["email"] not in member_keys
    ]
    print(f"\nNON-confirmed accounts with no item    : {len(nonconfirmed_gap)}")
    for u in sorted(nonconfirmed_gap, key=lambda x: x["created"] or 0)[-20:]:
        print(f"  {u['created'].strftime('%m-%d %H:%M') if u['created'] else '?'}  {u['status']:22s} {u['email']}")

    # --- 4. Member items with no account (should be near zero post-cleanup) --
    emails = {u["email"] for u in users if u["email"]}
    orphans = sorted(member_keys - emails)
    print(f"\nMEMBER# items with no Cognito account  : {len(orphans)}")
    for o in orphans[:20]:
        print(f"  {o}")

    # --- 5. Daily registration window (account creation dates) --------------
    daily_users: dict[str, int] = {}
    for u in users:
        if u["created"]:
            day = u["created"].strftime("%Y-%m-%d")
            daily_users[day] = daily_users.get(day, 0) + 1
    print("\nAccounts created per day (last 10 days):")
    for day in sorted(daily_users)[-10:]:
        print(f"  {day}: {daily_users[day]}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
