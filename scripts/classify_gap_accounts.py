#!/usr/bin/env python3
"""READ-ONLY: classify every CONFIRMED-with-no-member-item gap account.

For each gap account (Dec 2026 sign-ups), decide WHY it has no MEMBER# item:
  - organizer : name attribute == email  -> created via the organizer sign-up
                path (accountType==='organizer'), which writes NO member item
                by design. Also usually holds an admin/super-admin group.
  - external  : email not on a Mapua domain -> also only reachable via the
                organizer path (the attendee path rejects non-Mapua emails).
  - orphan    : Mapua email with a real (non-email) name and NO admin group ->
                an attendee whose Cognito user exists but whose member write
                never landed (failed/absent DynamoDB write).
Reads groups per account via admin-list-groups-for-user.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env, TABLE_NAME, REGION  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402

MAPUA = re.compile(r"@(mymail\.)?mapua\.edu\.ph$")


def main() -> int:
    load_env()
    pool_id = os.environ["COGNITO_USER_POOL_ID"].strip()
    admin_group = os.environ.get("COGNITO_ADMIN_GROUP", "").strip().strip('"')
    super_group = os.environ.get("COGNITO_SUPER_ADMIN_GROUP", "super-admin").strip().strip('"')

    cognito = boto3.client("cognito-idp", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))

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

    buckets: dict[str, list[str]] = {"organizer": [], "external": [], "orphan-attendee": [], "no-email": []}
    token = None
    total_dec = 0
    while True:
        kwargs = {"UserPoolId": pool_id, "Limit": 60}
        if token:
            kwargs["PaginationToken"] = token
        page = cognito.list_users(**kwargs)
        for u in page.get("Users", []):
            created = u.get("UserCreateDate")
            if not created or created.year < 2026 or created.month < 12:
                continue
            total_dec += 1
            attrs = {a["Name"]: a["Value"] for a in u.get("Attributes", [])}
            email = (attrs.get("email", "") or "").strip().lower()
            name = (attrs.get("name", "") or "").strip()
            if not email:
                buckets["no-email"].append(f"{u.get('Username')} (name={name!r})")
                continue
            if email in member_keys:
                continue  # healthy

            # gap account -> classify
            try:
                groups = [g["GroupName"] for g in cognito.admin_list_groups_for_user(UserPoolId=pool_id, Username=u["Username"]).get("Groups", [])]
            except Exception:  # noqa: BLE001
                groups = []
            is_admin = bool(set(groups) & {admin_group, super_group})
            tag = f"{email}  name={name!r}  groups={groups}"
            if not MAPUA.search(email):
                buckets["external"].append(tag)
            elif name.lower() == email or is_admin:
                buckets["organizer"].append(tag)
            else:
                buckets["orphan-attendee"].append(tag)
        token = page.get("PaginationToken")
        if not token:
            break

    print(f"Dec 2026 accounts examined: {total_dec}")
    for label, rows in buckets.items():
        print(f"\n===== {label.upper()} : {len(rows)} =====")
        for r in rows[:60]:
            print(f"  {r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
