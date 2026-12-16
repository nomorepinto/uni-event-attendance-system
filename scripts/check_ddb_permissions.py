#!/usr/bin/env python3
"""READ-ONLY: enumerate the DynamoDB actions the app's IAM identity is allowed.

The re-register save path (upsertMemberProfile) and org selection
(updateMemberCurrentOrganization) both issue DynamoDB UpdateItem. Normal sign-up
(registerMember) uses TransactWriteItems. If UpdateItem is not granted but
TransactWriteItems is, re-register saves fail with AccessDenied while sign-ups
succeed -> exactly the observed data (0 items lacking current_organization).

Prints every policy statement affecting dynamodb:* for the calling identity
(IAM user or role), including Allow/NotAction/Deny and resources.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_member_gap import load_env  # noqa: E402

import boto3  # noqa: E402
from botocore.config import Config  # noqa: E402


def summarize_statements(policy_doc, source):
    for st in policy_doc.get("Statement", []):
        actions = st.get("Action", [])
        if isinstance(actions, str):
            actions = [actions]
        # keep only dynamodb-ish statements
        if not any("dynamodb" in str(a).lower() for a in actions):
            continue
        print(f"  [{source}] Effect={st.get('Effect')}")
        print(f"      Action={actions}")
        print(f"      Resource={st.get('Resource')}")
        cond = st.get("Condition")
        if cond:
            print(f"      Condition={json.dumps(cond)}")


def main() -> int:
    load_env()
    iam = boto3.client("iam", config=Config(retries={"max_attempts": 10, "mode": "adaptive"}))
    arn = boto3.client("sts").get_caller_identity()["Arn"]
    print(f"Caller identity ARN: {arn}")

    if ":user/" in arn:
        user = arn.split("/")[-1]
        print(f"IAM USER: {user}")
        try:
            inline = iam.list_user_policies(UserName=user).get("Policies", [])
        except Exception as exc:  # noqa: BLE001
            print(f"  (cannot list inline policies: {exc})")
            inline = []
        for p in inline:
            doc = iam.get_user_policy(UserName=user, PolicyName=p["PolicyName"])["PolicyVersion"]["Document"]
            summarize_statements(json.loads(doc) if isinstance(doc, str) else doc, f"inline:{p['PolicyName']}")
        attached = iam.list_attached_user_policies(UserName=user).get("Policies", [])
        print(f"ATTACHED MANAGED POLICIES: {[p['PolicyName'] for p in attached]}")
        for p in attached:
            ver = iam.get_policy(PolicyArn=p["Arn"])["Policy"]["DefaultVersionId"]
            doc = iam.get_policy_version(PolicyArn=p["Arn"], VersionId=ver)["PolicyVersion"]["Document"]
            summarize_statements(doc, f"managed:{p['PolicyName']}")
    elif ":role/" in arn:
        role = arn.split("/")[-1]
        print(f"IAM ROLE: {role}")
        for p in iam.list_role_policies(RoleName=role)["Policies"]:
            doc = iam.get_role_policy(RoleName=role, PolicyName=p["PolicyName"])["PolicyVersion"]["Document"]
            summarize_statements(doc, f"inline:{p['PolicyName']}")
        for p in iam.list_attached_role_policies(RoleName=role)["Policies"]:
            ver = iam.get_policy(PolicyArn=p["Arn"])["Policy"]["DefaultVersionId"]
            doc = iam.get_policy_version(PolicyArn=p["Arn"], VersionId=ver)["PolicyVersion"]["Document"]
            summarize_statements(doc, f"managed:{p['PolicyName']}")
    else:
        print("Assumed-role session or other principal; check the underlying role policy manually.")
        return 1

    # NON-MUTATING permission probe: UpdateItem with an invalid expression.
    # Authz is evaluated before parsing, so:
    #   AccessDeniedException -> UpdateItem NOT permitted (re-register would 500)
    #   ValidationException   -> UpdateItem IS permitted (no write happens)
    print("\nNon-mutating UpdateItem permission probe (condition can never pass, no write):")
    from diagnose_member_gap import TABLE_NAME, REGION
    ddb = boto3.client("dynamodb", region_name=REGION, config=Config(retries={"max_attempts": 3}))
    try:
        ddb.update_item(
            TableName=TABLE_NAME,
            Key={"PK": {"S": "MEMBER#__permission_probe__"}, "SK": {"S": "MEMBER#__permission_probe__"}},
            UpdateExpression="SET full_name = :x",
            ExpressionAttributeValues={":x": {"S": "probe"}},
            ConditionExpression="attribute_exists(PK)",
        )
        print("  Unexpected success (no error) - investigate!")
    except Exception as exc:  # noqa: BLE001
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", type(exc).__name__)
        print(f"  UpdateItem -> {code}")
        if code == "AccessDeniedException":
            print("  => UpdateItem is DENIED for this identity (re-register would 500).")
        elif code == "ConditionalCheckFailedException":
            print("  => UpdateItem is PERMITTED (authz passed; condition blocked the write, nothing written).")
        else:
            print(f"  => inconclusive ({code}); check table name / other errors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
