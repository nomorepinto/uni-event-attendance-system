#!/usr/bin/env python3
"""Count MEMBER# identity items in the DynamoDB table.

The app keys every member identity on PK=SK=MEMBER#(email). Organization
membership rows (PK=ORGANIZATION#..., SK=MEMBER#...) and attendance rows are
NOT member identity items, so filtering on PK prefix "MEMBER#" counts exactly
the members — matching scripts/clear_legacy_members.mjs.

Usage:
    python scripts/count_members.py
    python scripts/count_members.py --table-name <table> --region <region> --profile <profile>

The table name and region are hardcoded below, so it runs standalone —
no repo, no .env. Only the recipient's AWS credentials (with dynamodb:Scan)
and boto3 are required.
"""

from __future__ import annotations

import argparse
import sys
from typing import Any

try:
    import boto3
    from botocore.config import Config
    from botocore.exceptions import BotoCoreError, ClientError
except ImportError:
    print("boto3 is required. Install it with: pip install boto3", file=sys.stderr)
    raise SystemExit(2)


MEMBER_PREFIX = "MEMBER#"

# Hardcoded so the script is portable (no .env / repo needed). Override with
# --table-name / --region if this ever changes.
TABLE_NAME = "arcus-qr-event-logger"
AWS_REGION = "ap-southeast-1"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Count MEMBER# identity items in the DynamoDB table."
    )
    parser.add_argument(
        "--table-name",
        default=TABLE_NAME,
        help=f"DynamoDB table name. Defaults to {TABLE_NAME}.",
    )
    parser.add_argument(
        "--region",
        default=AWS_REGION,
        help=f"AWS region. Defaults to {AWS_REGION}.",
    )
    parser.add_argument("--profile", help="Optional AWS CLI profile name.")
    return parser.parse_args()


def create_client(args: argparse.Namespace) -> Any:
    session = boto3.Session(
        profile_name=args.profile,
        region_name=args.region,
    )
    return session.client(
        "dynamodb",
        config=Config(retries={"max_attempts": 10, "mode": "adaptive"}),
    )


def count_members(client: Any, table_name: str) -> int:
    total = 0
    exclusive_start_key = None
    while True:
        kwargs = {
            "TableName": table_name,
            "Select": "COUNT",
            "FilterExpression": "begins_with(#pk, :prefix)",
            "ExpressionAttributeNames": {"#pk": "PK"},
            "ExpressionAttributeValues": {":prefix": {"S": MEMBER_PREFIX}},
        }
        if exclusive_start_key:
            kwargs["ExclusiveStartKey"] = exclusive_start_key

        result = client.scan(**kwargs)
        total += result.get("Count", 0)

        last_key = result.get("LastEvaluatedKey")
        if not last_key:
            break
        exclusive_start_key = last_key
        print(f"\r  scanned {total} so far...", end="", flush=True)

    if total:
        print()
    return total


def main() -> int:
    args = parse_args()
    table_name = args.table_name

    try:
        client = create_client(args)
        total = count_members(client, table_name)
    except (BotoCoreError, ClientError) as error:
        print(f"Could not count member items: {error}", file=sys.stderr)
        return 1

    print(f"Table   : {table_name}")
    print(f"Members : {total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
