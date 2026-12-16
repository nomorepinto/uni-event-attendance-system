#!/usr/bin/env python3
"""READ-ONLY: dump status/attributes/dates for specific gap accounts."""

from __future__ import annotations

import sys
from datetime import timezone

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from diagnose_member_gap import load_env  # reuse .env loader

import boto3
from botocore.config import Config
from boto3.dynamodb.types import TypeDeserializer

EMAILS = [
    # gmail / non-standard domains that should have been rejected at sign-up
    "rheangarcia740@gmail.com",
    "joelvblgt@gmail.com",
    "hermielyngajeto0@gmail.com",
    "kbatuzon@gmail.com",
    "lausafredrich06@gmail.com",
    "isabelacodilla527@gmail.com",
    "shirlynlopez07@gmail.com",
    "siamiguel514@gmail.com",
    "erviesante07@gmail.com",
    "carlowendelacruz9002@gmail.com",
    "xavierethant@gmail.com",
    # typo domain that fails the Mapua rule
    "rvggarcia@mymapua.edu.ph",
    # proper @mymail addresses with no member item
    "kmcgarcia@mymail.mapua.edu.ph",
    "cbbsantos@mymail.mapua.edu.ph",
    "paaguevarra@mymail.mapua.edu.ph",
    "dkmtuazon@mymail.mapua.edu.ph",
    "valbagasala@mymail.mapua.edu.ph",
    "frkentjiro@mymail.mapua.edu.ph",
]

TABLE_NAME = "arcus-qr-event-logger"
REGION = "ap-southeast-1"


def fmt(dt) -> str:
    if not dt:
        return "?"
    return dt.astimezone(timezone.utc).strftime("%b %d %H:%M:%S UTC")


def main() -> int:
    load_env()
    pool_id = __import__("os").environ["COGNITO_USER_POOL_ID"].strip()
    cognito = boto3.client(
        "cognito-idp",
        region_name=REGION,
        config=Config(retries={"max_attempts": 10, "mode": "adaptive"}),
    )
    ddb = boto3.client(
        "dynamodb",
        region_name=REGION,
        config=Config(retries={"max_attempts": 10, "mode": "adaptive"}),
    )
    deser = TypeDeserializer()

    for email in EMAILS:
        try:
            user = cognito.admin_get_user(UserPoolId=pool_id, Username=email)
            attrs = {a["Name"]: a["Value"] for a in user.get("Attributes", [])}
            print(
                f"\n{email}\n"
                f"  status={user.get('UserStatus')}  created={fmt(user.get('UserCreateDate'))}"
                f"  modified={fmt(user.get('UserLastModifiedDate'))}\n"
                f"  name_attr={attrs.get('name', '(none)')!r}  verified={attrs.get('email_verified')}"
            )
            got = ddb.get_item(TableName=TABLE_NAME, Key={"PK": {"S": f"MEMBER#{email}"}, "SK": {"S": f"MEMBER#{email}"}})
            if "Item" in got:
                item = {k: deser.deserialize(v) for k, v in got["Item"].items()}
                print(f"  MEMBER ITEM EXISTS: {item}")
            else:
                print("  member item: MISSING")
        except cognito.exceptions.UserNotFoundException:
            print(f"\n{email}\n  NO COGNITO ACCOUNT")
        except Exception as err:  # noqa: BLE001
            print(f"\n{email}\n  error: {type(err).__name__}: {err}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
