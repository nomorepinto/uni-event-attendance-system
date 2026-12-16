#!/usr/bin/env python3
"""READ-ONLY: CloudTrail audit of Cognito admin writes Dec 13-16.

Shows who called AdminCreateUser / AdminSetUserPassword / SignUp / AdminConfirmSignUp
in the app user pool, with source IP and user agent, to distinguish app-originated
sign-ups from console/CLI account creation.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import boto3
from botocore.config import Config

REGION = "ap-southeast-1"
WANT = {"AdminCreateUser", "AdminSetUserPassword", "SignUp", "AdminConfirmSignUp", "DeleteUser", "AdminDeleteUser"}


def load_env() -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from diagnose_member_gap import load_env as _load

    _load()


def main() -> int:
    load_env()
    pool_id = os.environ.get("COGNITO_USER_POOL_ID", "").strip()
    ct = boto3.client(
        "cloudtrail",
        region_name=REGION,
        config=Config(retries={"max_attempts": 10, "mode": "adaptive"}),
    )

    start = datetime(2026, 12, 13, 16, 0, tzinfo=timezone.utc)
    end = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)

    counts: dict[str, dict[str, int]] = {}
    for wanted in sorted(WANT):
        token = None
        pages = 0
        while True:
            kwargs = {
                "StartTime": start,
                "EndTime": end,
                "MaxResults": 50,
                "LookupAttributes": [
                    {"AttributeKey": "EventName", "AttributeValue": wanted}
                ],
            }
            if token:
                kwargs["NextToken"] = token
            page = ct.lookup_events(**kwargs)
            events = page.get("Events", [])
            pages += 1
            for ev in events:
                full = json.loads(ev["CloudTrailEvent"])
                ua = full.get("userAgent", "")[:40]
                ip = full.get("sourceIPAddress", "")
                who = full.get("userIdentity", {}).get("userName") or full.get("username", "?")
                params = full.get("requestParameters") or {}
                email = (
                    params.get("Username")
                    or params.get("username")
                    or (params.get("authParameters") or {}).get("USERNAME")
                    or ""
                )
                key = (ev["EventName"], who, ip, ua, "pool" if pool_id in ev.get("CloudTrailEvent", "") else "other-pool")
                bucket = counts.setdefault(key, {})
                stamp = ev["EventTime"].strftime("%b %d %H:%M")
                email = f"{email.lower()} @{stamp}" if email else f"(no username) @{stamp}"
                bucket[email] = bucket.get(email, 0) + 1
            token = page.get("NextToken")
            if not token or not events:
                break

    print(f"Audited cognito-idp write events {start} -> {end}\n")
    for (name, who, ip, ua, pool), emails in sorted(counts.items()):
        print(f"{name}  by={who}  ip={ip}  agent={ua!r}  {pool}")
        for email, n in sorted(emails.items())[:12]:
            print(f"    {email or '(no username in event)'} x{n}")
        if len(emails) > 12:
            print(f"    ...and {len(emails) - 12} more addresses")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
