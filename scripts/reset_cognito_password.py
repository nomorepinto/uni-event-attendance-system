#!/usr/bin/env python3
"""Reset a member's Amazon Cognito password to a password you supply.

Use case: the self-service reset code never arrives (Cognito throttling or the
sandbox email cap), so an operator at the registration table sets the account's
password directly through the admin API. No email is sent by this operation and
the user's confirmation status is unchanged, so they can sign in immediately
with the new password.

Usage:
    python scripts/reset_cognito_password.py --email user@example.com --password 'NewPass1!'
    python scripts/reset_cognito_password.py --email user@example.com          # prompts for the password
    python scripts/reset_cognito_password.py                                   # no arguments: prompts for everything
    python scripts/reset_cognito_password.py --email user@example.com -p 'Tmp1!abc' --force-change

Run with no arguments and the script asks for the email and password with
console prompts (the password echo is suppressed via getpass where the terminal
supports it, and falls back to visible input otherwise).

The user pool id and region come from .env (COGNITO_USER_POOL_ID, AWS_REGION)
and can be overridden with --user-pool-id / --region. Only AWS credentials with
cognito-idp:AdminSetUserPassword on that pool are required.

The password is never printed or logged. Passing --password puts it in your
shell history, so prefer the prompt.
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path
from typing import Any

try:
    import boto3
    from botocore.config import Config
    from botocore.exceptions import BotoCoreError, ClientError
except ImportError:
    print("boto3 is required. Install it with: pip install boto3", file=sys.stderr)
    raise SystemExit(2)


def print_prompt(label: str) -> str:
    """Print the prompt text, then read a line.

    print() flushes before input() so the question is visible even when
    stdout is block-buffered (e.g. piped or some Windows terminals).
    """
    print(label, end="", flush=True)
    return input()


def prompt_password(label: str) -> str:
    """Ask for a password with a console print; hide echo when possible."""
    try:
        return getpass.getpass(label)
    except (EOFError, KeyboardInterrupt):
        raise
    except Exception:
        # No controlling terminal for getpass; fall back to visible input.
        return print_prompt(label)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Set a Cognito account's password to the provided password.",
    )
    parser.add_argument("--email", help="Account email (sign-in alias). Prompts when omitted.")
    parser.add_argument(
        "--password",
        help="New password. Prompts securely when omitted.",
    )
    parser.add_argument(
        "--force-change",
        action="store_true",
        help=(
            "Set a temporary password instead: the user's status becomes "
            "FORCE_CHANGE_PASSWORD and the app asks them to choose a new one on "
            "next sign-in. Default is a permanent password they can use as-is."
        ),
    )
    parser.add_argument(
        "--user-pool-id",
        help="Cognito user pool id. Defaults to COGNITO_USER_POOL_ID.",
    )
    parser.add_argument(
        "--region",
        help="AWS region. Defaults to AWS_REGION or the active AWS profile.",
    )
    parser.add_argument("--profile", help="Optional AWS CLI profile name.")
    return parser.parse_args()


def load_project_env() -> None:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.exists():
        return

    for raw_line in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        name = name.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if name:
            os.environ.setdefault(name, value)


def create_client(args: argparse.Namespace) -> Any:
    session = boto3.Session(
        profile_name=args.profile,
        region_name=args.region or os.getenv("AWS_REGION") or None,
    )
    return session.client(
        "cognito-idp",
        config=Config(retries={"max_attempts": 10, "mode": "adaptive"}),
    )


def read_user(client: Any, user_pool_id: str, username: str) -> dict[str, Any]:
    """Looks the account up by its email alias.

    The pool signs people in with email but stores a generated UUID as the user
    name, so every admin write has to use the resolved Username rather than the
    alias it was given.
    """
    return client.admin_get_user(UserPoolId=user_pool_id, Username=username)


def describe_password_rejection(error: ClientError) -> str:
    code = error.response.get("Error", {}).get("Code", "")
    if code == "InvalidPasswordException":
        return (
            "The password doesn't satisfy the user pool's password policy "
            "(length, character classes, or recently-used passwords)."
        )
    if code == "TooManyRequestsException":
        return "Cognito is throttling admin requests for this user. Wait a minute and retry."
    if code == "NotAuthorizedException":
        return "The supplied credentials can't administer this user pool."
    return f"Cognito rejected the request: {code or error}"


def main() -> int:
    load_project_env()
    args = parse_args()

    user_pool_id = args.user_pool_id or os.getenv("COGNITO_USER_POOL_ID", "").strip()
    if not user_pool_id:
        print(
            "COGNITO_USER_POOL_ID is required in .env, the environment, "
            "or --user-pool-id.",
            file=sys.stderr,
        )
        return 2

    if args.email:
        email = args.email.strip().lower()
    else:
        email = print_prompt("Account email: ").strip().lower()
    if not email:
        print("An email is required.", file=sys.stderr)
        return 2

    password = args.password or prompt_password(f"New password for {email}: ")
    if not password:
        print("A password is required.", file=sys.stderr)
        return 2
    if any(character.isspace() for character in password):
        print(
            "Cognito passwords can't contain whitespace.",
            file=sys.stderr,
        )
        return 2

    try:
        client = create_client(args)
        try:
            user = read_user(client, user_pool_id, email)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "UserNotFoundException":
                print(f"No Cognito account exists for {email}.", file=sys.stderr)
                return 1
            raise

        resolved_username = user.get("Username") or email
        client.admin_set_user_password(
            UserPoolId=user_pool_id,
            Username=resolved_username,
            Password=password,
            Permanent=not args.force_change,
        )

        # Confirm the write landed, and report the status the user will sign in
        # against.
        updated = read_user(client, user_pool_id, resolved_username)
    except (BotoCoreError, ClientError) as error:
        if isinstance(error, ClientError):
            print(describe_password_rejection(error), file=sys.stderr)
        else:
            print(f"Could not reach Cognito: {error}", file=sys.stderr)
        return 1

    print(f"Password updated for {email}.")
    print(f"User pool : {user_pool_id}")
    print(f"Cognito user name: {updated.get('Username', '')}")
    print(f"Status    : {updated.get('UserStatus', '')}")
    if args.force_change:
        print("Next sign-in will require the NEW_PASSWORD_REQUIRED challenge.")
    else:
        print("The account can sign in with this password immediately.")
    print(
        "Note: existing sessions aren't revoked by this call, so tokens already "
        "issued keep working until they expire."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
