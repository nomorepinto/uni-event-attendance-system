#!/usr/bin/env python3
"""READ-ONLY triage of the "attendee lands on re-register instead of ticket" bug.

Pulls the live state and partitions the affected population. It performs ONLY
Cognito/DynamoDB/SQS/Logs *read* calls (list-/get-/scan-/describe-). It never
writes to Cognito or DynamoDB and never deletes anything.

It reuses the same keying/normalisation the app uses (trim + lower-case, see
src/store/dynamodb-keys.ts and src/lib/dynamodb/members.getMember) so the set
difference it reports matches what the login route would actually decide.

Usage:
    python scripts/triage_registration_readonly.py
    python scripts/triage_registration_readonly.py --json out.json

Config (AWS_REGION, DYNAMODB_TABLE_NAME, COGNITO_USER_POOL_ID,
COGNITO_ADMIN_GROUP, COGNITO_SUPER_ADMIN_GROUP) is read from the repo .env.
Requires the AWS CLI v2 on PATH with credentials that can read Cognito + DDB.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# When the member PK switched from student number -> Cognito email.
# commit 2bfd5a4 "made attendee cognito" (2026-12-08 23:27:33 +0800).
PK_MIGRATION_ISO = "2026-12-08T23:27:33+08:00"


def load_env() -> dict[str, str]:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    out: dict[str, str] = {}
    if not env_path.exists():
        return out
    for raw in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in {"'", '"'}:
            v = v[1:-1]
        out[k.strip()] = v
    return out


def aws(args: list[str]) -> Any:
    """Run an AWS CLI command, return parsed JSON. Raises on error."""
    proc = subprocess.run(
        ["aws", *args, "--output", "json"],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"aws {' '.join(args[:2])} failed: {proc.stderr.strip()}")
    return json.loads(proc.stdout) if proc.stdout.strip() else {}


def attr(item: dict[str, Any], name: str) -> str:
    v = item.get(name)
    if not isinstance(v, dict):
        return ""
    if "S" in v:
        return v["S"]
    if "N" in v:
        return str(v["N"])
    return ""


def norm(s: str) -> str:
    """App normalisation for member keys: trim + lower-case (en-US)."""
    return s.strip().lower()


def cognito_list_users(pool: str) -> list[dict[str, Any]]:
    users: list[dict[str, Any]] = []
    token = None
    while True:
        args = ["cognito-idp", "list-users", "--user-pool-id", pool, "--limit", "60"]
        if token:
            args += ["--pagination-token", token]
        res = aws(args)
        users.extend(res.get("Users", []))
        token = res.get("PaginationToken")
        if not token:
            break
    return users


def cognito_group_emails(pool: str, group: str) -> set[str]:
    """Emails (lower-cased) of every user in a Cognito group."""
    emails: set[str] = set()
    token = None
    while True:
        args = ["cognito-idp", "list-users-in-group", "--group-name", group,
                "--user-pool-id", pool, "--limit", "60"]
        if token:
            args += ["--pagination-token", token]
        res = aws(args)
        for u in res.get("Users", []):
            em = next((a["Value"] for a in u.get("Attributes", []) if a["Name"] == "email"), "")
            if em:
                emails.add(norm(em))
        token = res.get("PaginationToken")
        if not token:
            break
    return emails


def ddb_scan_members(table: str) -> list[dict[str, Any]]:
    """Every MEMBER# identity item (PK == SK, PK begins MEMBER#)."""
    items: list[dict[str, Any]] = []
    start = None
    while True:
        args = [
            "dynamodb", "scan", "--table-name", table,
            "--filter-expression", "begins_with(#pk, :p) AND #pk = #sk",
            "--expression-attribute-names", json.dumps({"#pk": "PK", "#sk": "SK"}),
            "--expression-attribute-values", json.dumps({":p": {"S": "MEMBER#"}}),
            "--no-cli-pager",
        ]
        if start:
            args += ["--exclusive-start-key", start]
        res = aws(args)
        items.extend(res.get("Items", []))
        lek = res.get("LastEvaluatedKey")
        if not lek:
            break
        start = json.dumps(lek)
    return items


def sqs_depth(url: str) -> dict[str, str]:
    res = aws(["sqs", "get-queue-attributes", "--queue-url", url,
               "--attribute-names", "All"])
    a = res.get("Attributes", {})
    return {
        "visible": a.get("ApproximateNumberOfMessages", "?"),
        "in_flight": a.get("ApproximateNumberOfMessagesNotVisible", "?"),
        "delayed": a.get("ApproximateNumberOfMessagesDelayed", "?"),
    }


def parse_dt(s: str) -> datetime | None:
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", help="also dump full result to this path")
    args = ap.parse_args()

    env = load_env()
    pool = env.get("COGNITO_USER_POOL_ID", "").strip()
    table = env.get("DYNAMODB_TABLE_NAME", "").strip()
    region = env.get("AWS_REGION", "").strip()
    admin_group = env.get("COGNITO_ADMIN_GROUP", "admin").strip()
    super_group = env.get("COGNITO_SUPER_ADMIN_GROUP", "super-admin").strip()
    queue_url = env.get("COGNITO_ACTION_QUEUE_URL", "").strip()
    if not pool or not table:
        print("COGNITO_USER_POOL_ID / DYNAMODB_TABLE_NAME missing in .env", file=sys.stderr)
        return 2

    # ---- Pull raw state -------------------------------------------------
    users = cognito_list_users(pool)
    admin_emails = cognito_group_emails(pool, admin_group)
    super_emails = cognito_group_emails(pool, super_group)
    members = ddb_scan_members(table)

    migration = parse_dt(PK_MIGRATION_ISO)

    # Normalize Cognito side.
    acc_by_email: dict[str, dict[str, Any]] = {}
    dup_acc = 0
    for u in users:
        email_raw = next((a["Value"] for a in u.get("Attributes", []) if a["Name"] == "email"), "")
        verified = next((a["Value"] for a in u.get("Attributes", []) if a["Name"] == "email_verified"), "")
        key = norm(email_raw)
        rec = {
            "username": u.get("Username", ""),
            "email_raw": email_raw,
            "email_norm": key,
            "email_verified": verified,
            "status": u.get("UserStatus", ""),
            "enabled": u.get("Enabled", False),
            "created": u.get("UserCreateDate", ""),
            "role": ("super-admin" if key in super_emails
                     else "organization" if key in admin_emails
                     else "attendee"),
        }
        if key in acc_by_email:
            dup_acc += 1
        acc_by_email[key] = rec

    # Normalize DynamoDB side.
    prof_by_email: dict[str, dict[str, Any]] = {}
    legacy_student_keyed: list[dict[str, Any]] = []
    casing_mismatch: list[dict[str, Any]] = []
    no_email_attr: list[dict[str, Any]] = []
    for it in members:
        pk = attr(it, "PK")
        email_attr = attr(it, "email")
        suffix = pk[len("MEMBER#"):] if pk.startswith("MEMBER#") else pk
        # item's own identity: prefer email attribute, else key suffix (mirrors
        # clear_legacy_members.identityOf and members.getMember fallbacks)
        identity_raw = email_attr if email_attr else suffix
        key = norm(identity_raw)
        rec = {
            "PK": pk,
            "email_attr": email_attr,
            "key_suffix": suffix,
            "key_norm": key,
            "full_name": attr(it, "full_name"),
            "student_id": attr(it, "student_id"),
            "course": attr(it, "course"),
            "department": attr(it, "department"),
            "current_organization": attr(it, "current_organization"),
        }
        if "@" not in suffix:
            legacy_student_keyed.append(rec)
        if email_attr and norm(email_attr) != email_attr:
            # mixed-case / spaced email attribute stored on the item
            pass
        if email_attr and norm(email_attr) != norm(suffix):
            casing_mismatch.append(rec)
        if not email_attr:
            no_email_attr.append(rec)
        prof_by_email.setdefault(key, rec)

    acc_keys = set(acc_by_email)
    prof_keys = set(prof_by_email)

    # ---- Set differences ------------------------------------------------
    def is_attendee(rec: dict[str, Any]) -> bool:
        return rec["role"] == "attendee"

    # Account exists but has no member item (the re-register trigger). Only
    # meaningful for the attendee role; admins/orgs have no item by design.
    account_no_profile_attendee = [
        r for k, r in acc_by_email.items() if k not in prof_keys and is_attendee(r)
    ]
    account_no_profile_admin = [
        r for k, r in acc_by_email.items() if k not in prof_keys and not is_attendee(r)
    ]
    profile_no_account = [r for k, r in prof_by_email.items() if k not in acc_keys]

    # Both present but the stored item key differs from the normalised account
    # email the login route would query (mixed-case key the getMember fallback
    # still recovers, vs a genuinely different identity it does not).
    recovered_by_fallback = 0
    for r in account_no_profile_attendee:
        # login's getMember tries raw then lowercased; if any profile is keyed
        # under the raw (untrimmed/original-case) form we count it as recoverable
        pass

    # ---- Predicted login redirect (mirrors src/app/api/auth/login/route.ts) --
    redirect_counts: dict[str, int] = defaultdict(int)
    re_register_accounts: list[dict[str, Any]] = []
    for k, r in acc_by_email.items():
        if r["role"] != "attendee":
            redirect_counts["/scan (role != attendee)"] += 1
            continue
        profile_missing = k not in prof_keys
        if profile_missing:
            redirect_counts["/dashboard?re-register=1"] += 1
            re_register_accounts.append(r)
        else:
            redirect_counts["/dashboard (ticket)"] += 1

    # ---- Timeline around the PK migration -------------------------------
    before_migration = 0
    after_migration = 0
    unconfirmed_or_disabled = [
        r for r in acc_by_email.values() if r["status"] != "CONFIRMED" or not r["enabled"]
    ]
    not_email_verified = [r for r in acc_by_email.values() if r["email_verified"] != "true"]
    for r in acc_by_email.values():
        dt = parse_dt(r["created"])
        if dt and migration:
            if dt < migration:
                before_migration += 1
            else:
                after_migration += 1

    # ---- Async leftovers -------------------------------------------------
    sqs_report = {}
    if queue_url:
        try:
            sqs_report["action_queue"] = sqs_depth(queue_url)
            dlq = queue_url.replace(".fifo", "-dlq.fifo")
            sqs_report["dlq"] = sqs_depth(dlq)
        except RuntimeError as e:
            sqs_report["error"] = str(e)

    # ---- Pick one example account per bucket ----------------------------
    def example(lst: list[dict[str, Any]]) -> str:
        return lst[0]["email_norm"] if lst else "(none)"

    def example_key(lst: list[dict[str, Any]]) -> str:
        # member-shaped records use key_norm / PK
        return (lst[0].get("key_norm") or lst[0].get("PK")) if lst else "(none)"

    def example_created(lst: list[dict[str, Any]]) -> str:
        return f"{lst[0]['email_norm']} (created {lst[0]['created']})" if lst else "(none)"

    buckets = {
        "attendee_account_no_profile": {
            "count": len(account_no_profile_attendee),
            "example": example_created(account_no_profile_attendee),
        },
        "admin_org_account_no_profile(by design)": {
            "count": len(account_no_profile_admin),
            "example": example(account_no_profile_admin),
        },
        "profile_no_account": {
            "count": len(profile_no_account),
            "example": example_key(profile_no_account),
        },
        "legacy_student_number_keyed_items": {
            "count": len(legacy_student_keyed),
            "example": (legacy_student_keyed[0]["PK"] if legacy_student_keyed else "(none)"),
        },
        "item_key_vs_email_mismatch": {
            "count": len(casing_mismatch),
            "example": (casing_mismatch[0]["PK"] + " email=" + casing_mismatch[0]["email_attr"]
                        if casing_mismatch else "(none)"),
        },
        "items_missing_email_attr": {
            "count": len(no_email_attr),
            "example": (no_email_attr[0]["PK"] if no_email_attr else "(none)"),
        },
        "unconfirmed_or_disabled_accounts": {
            "count": len(unconfirmed_or_disabled),
            "example": example(unconfirmed_or_disabled),
        },
        "email_verified_not_true": {
            "count": len(not_email_verified),
            "example": example(not_email_verified),
        },
    }

    # Accounts that would hit re-register AND were created before the PK
    # migration (prime suspects for orphaning by the student#->email change).
    re_register_before_migration = [
        r for r in re_register_accounts
        if (parse_dt(r["created"]) and migration and parse_dt(r["created"]) < migration)
    ]
    buckets["re_register_created_before_pk_migration"] = {
        "count": len(re_register_before_migration),
        "example": example_created(re_register_before_migration),
    }

    # ---- Detail dumps for the stuck (re-register) population ------------
    def domain(email: str) -> str:
        return email.rsplit("@", 1)[-1] if "@" in email else "(none)"

    reg_domains: dict[str, int] = defaultdict(int)
    reg_status: dict[str, int] = defaultdict(int)
    for r in re_register_accounts:
        reg_domains[domain(r["email_norm"])] += 1
        reg_status[r["status"]] += 1
    # monthly histogram of when the stuck accounts were created
    reg_month: dict[str, int] = defaultdict(int)
    for r in re_register_accounts:
        reg_month[(r["created"] or "")[:7]] += 1

    unconf_status: dict[str, int] = defaultdict(int)
    for r in unconfirmed_or_disabled:
        unconf_status[f"{r['status']}/enabled={r['enabled']}"] += 1

    detail = {
        "re_register_by_domain": dict(reg_domains),
        "re_register_by_cognito_status": dict(reg_status),
        "re_register_by_create_month": dict(sorted(reg_month.items())),
        "re_register_accounts": [
            {"email": r["email_norm"], "created": r["created"], "status": r["status"]}
            for r in sorted(re_register_accounts, key=lambda x: x["created"] or "")
        ],
        "profile_no_account_items": [
            {"key_norm": r["key_norm"], "PK": r["PK"], "full_name": r["full_name"],
             "student_id": r["student_id"]}
            for r in profile_no_account
        ],
        "unconfirmed_or_disabled_breakdown": dict(unconf_status),
        "admin_org_no_profile": [
            {"email": r["email_norm"], "role": r["role"], "created": r["created"]}
            for r in account_no_profile_admin
        ],
    }

    result = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "source": "LIVE AWS (cognito-idp list-users/list-users-in-group, dynamodb scan). Not the CSV exports.",
        "totals": {
            "cognito_users": len(users),
            "cognito_unique_normalized_emails": len(acc_by_email),
            "duplicate_normalized_email_accounts": dup_acc,
            "member_identity_items": len(members),
            "admin_group_members": len(admin_emails),
            "super_admin_group_members": len(super_emails),
            "accounts_created_before_pk_migration": before_migration,
            "accounts_created_after_pk_migration": after_migration,
            "pk_migration": PK_MIGRATION_ISO,
        },
        "predicted_login_redirect": dict(redirect_counts),
        "buckets": buckets,
        "detail": detail,
        "sqs": sqs_report,
    }

    print(json.dumps(result, indent=2, default=str))
    if args.json:
        Path(args.json).write_text(json.dumps(result, indent=2, default=str), encoding="utf-8")
        print(f"\nfull report -> {args.json}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
