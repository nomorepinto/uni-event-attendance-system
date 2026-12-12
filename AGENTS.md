<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

# AGENTS.md — Planning Reference

> Purpose: the ground-truth map of this system — local code **and** the AWS
> resources it depends on — for use when planning features together. Every AWS
> fact below was verified against the live account (region `ap-southeast-1`,
> account `268670073657`, IAM user `jedrickocenar`), not inferred from filenames.
> Sections marked **[VERIFY]** were re-checked on 2026-12-12; run the listed CLI
> command before relying on them again.

## 1. What this app is

A QR-based event attendance/registration system for university student
organizations. Participants register (or are entered as guests) → get a QR code
encoding their student number → an admin scans it at an event to check them in
and out → attendance is exported as CSV. Organizations are imported via CSV.

- **Framework:** Next.js `16.3.3` (App Router, React `19.2.8`), TypeScript,
  Tailwind v4, shadcn/`@base-ui/react` UI, `zustand` client stores.
- **Backend:** AWS DynamoDB (single table) + Amazon Cognito (OAuth). No DB ORM;
  all data access is raw `@aws-sdk/lib-dynamodb` commands in `src/lib/dynamodb/*`.
- **Other:** `html5-qrcode` / `qr-scanner` (scan), `qrcode` (generate),
  `csv-parse` (org import), `aws-jwt-verify` (token verification),
  `server-only` (server-only module guard).
- **`package.json` name is `scan-to-pdf`** — stale/misleading; the product is the
  attendance system. Don't trust that name.
- **Tests:** `npm test` runs four node test files (`merge-events`,
  `organization-csv`, `member-registration`, `authz-guard`). `authz-guard.test.ts`
  is the executable authorization matrix (§4). No harness for the DynamoDB layer.

## 2. Architecture & request flow

```
Browser (client zustand stores, QR scanner)
   │  fetch /api/*  (cookies attached)
   ▼
proxy.ts (Next middleware)  ── cookie-presence gate for matched routes
   ▼
app/api/**/route.ts (handler) ── requireAdminApi()/requireSuperAdmin checks
   ▼
src/lib/dynamodb/*.ts (server-only AWS SDK calls) + src/lib/auth/*
   ▼
DynamoDB single table  "arcus-qr-event-logger"
```

- **`src/proxy.ts`** is the middleware. For the routes it matches, it lets a
  request through if an access/refresh cookie exists, else returns `401` for
  `/api/*` or redirects pages to `/api/auth/login`. It is a **cookie-presence**
  check only — real verification/authorization happens in the handlers and page
  components via `session.ts`. Which routes are matched/public and which handlers
  are gated is enforced by `src/lib/authz-guard.test.ts` (§4), not by this prose.
- **`src/lib/auth/session.ts`** is the security core: verifies Cognito JWTs with
  `aws-jwt-verify`, manages httpOnly cookies, and exposes the gate functions.
- **Pages** are server components that call a gate before rendering
  (see §4). Client components (e.g. `QRScanner`, `ScannerWorkspace`,
  `AttendanceDashboard`) call `/api/*` via the zustand stores in `src/store/*`.

## 3. Data model — one DynamoDB table

**Table:** `arcus-qr-event-logger` · PK=`PK`(HASH) · SK=`SK`(RANGE) · **2,167
items** [VERIFY: `aws dynamodb describe-table --region ap-southeast-1
--table-name arcus-qr-event-logger --query Table.GlobalSecondaryIndexes[].IndexName`]
· all keys/attrs are **strings** except numeric timestamps stored as strings.

Key prefixes are built in `src/store/dynamodb-keys.ts` (`memberItemKey`,
`eventItemKey`, `organizationItemKey`). A single table stores five logical
entity types, distinguished by their PK/SK prefix pattern:

| Entity | PK | SK | Written by | Indexes |
|---|---|---|---|---|
| **Member** | `MEMBER#<student_id>` | `MEMBER#<student_id>` | `registerMember` (`/api/forms`) | base table |
| **Event** | `EVENT#<uuid>` | `EVENT#<uuid>` | `createEvent` (`/api/events` POST) | GSI1, GSI3 |
| **Attendance** | `EVENT#<uuid>` | `MEMBER#<student_id>` | `checkIn`/`recordLeave` (`/api/checkin`) | base table |
| **Organization** | `ORGANIZATION#<uuid>` | `ORGANIZATION#<uuid>` | `upsertOrganizations` (`/api/organizations`), Python scripts | GSI4 |
| **Organization Member** (relationship) | `ORGANIZATION#<uuid>` | `MEMBER#<student_id>` | **Python scripts ONLY — never by app code** (see G3) | base table |

Global Secondary Indexes (all confirmed **ACTIVE** [VERIFY]):

- **GSI1** `GSI1PK`/`GSI1SK` — `GSI1PK="EVENT"`, `GSI1SK=<created ms epoch>`. Used
  by `queryAllEvents` to list every event newest-first.
- **GSI3** `GSI3PK`/`GSI3SK` — `GSI3PK="ORGANIZATION"`, `GSI3SK=ORGANIZATION#<uuid>`.
  Used by `queryEventsByOrganization` to filter events by org.
- **GSI4** `GSI4PK`/`GSI4SK` — `GSI4PK="ORGANIZATION"`,
  `GSI4SK=<normalized_name>#<uuid>`. Used by `listOrganizationRecords` to list
  orgs. **It already exists and is ACTIVE** — the note in
  `src/store/dynamodb-item-structure.txt` saying "create that index before
  enabling org selection" is stale (see G4).

Entity attributes of note:
- **Member**: `full_name`, `student_id` (== key suffix), `course` (from form
  `programYear`), `department`, `current_organization` (uuid or `""` = no org),
  `registration_version`.
- **Attendance**: `member_organization` (org captured **at check-in time**,
  snapshot of the member's `current_organization`), `scannedAt`, `leftAt`,
  `timestamp`. `listEventCheckIns` joins these back to Member items via
  `BatchGet` to enrich the CSV export with name/course/dept.

QR payload: the QR encodes the **raw `student_id`** (`src/lib/qr-code.ts` →
`generateQrDataUrl`). Guests have no student number — `/api/forms` generates a
`crypto.randomUUID()` as their `student_id`, so their QR/member key is
`MEMBER#<uuid>` (see `src/app/api/forms/route.ts:38-40`).

## 4. Auth / authorization model

**Protocol:** Cognito Hosted UI, **OAuth 2.0 authorization-code + PKCE (S256)**
with a **confidential client** (client secret). Flow lives in
`src/lib/auth/cognito.ts`:

1. `/api/auth/login` → builds `/oauth2/authorize` URL (PKCE challenge, `state`,
   `nonce`, scope `openid email`), sets short-lived OAuth cookies, redirects.
2. Cognito Hosted UI authenticates → redirects to `/api/auth/callback`.
3. Callback validates `state`, exchanges `code`+verifier at `/oauth2/token`
   (HTTP Basic `client_id:client_secret`), verifies the **ID token** (nonce
   check) and the **access token** (group check), then sets `access`/`refresh`
   cookies and redirects to `next`.
4. `/api/auth/refresh` re-mints an access token from the refresh cookie when the
   access token is expired/missing.
5. `/api/auth/logout` revokes the refresh token (`/oauth2/revoke`) and redirects
   to Cognito `/logout` (303).

**Cookies** (`src/lib/auth/cookie-names.ts`, set httpOnly, `sameSite=lax`,
`secure` only in production): access token, refresh token (30d), and the
transient OAuth `state`/`verifier`/`nonce`/`next` (10 min). Access token lives in
a cookie read server-side; there is **no** client-readable session.

**Group gating** (`session.ts`) — verification uses the **access token's**
`cognito:groups`:
- `getAccessVerifier` accepts a user holding **`admin` OR `super-admin`**
  (`aws-jwt-verify` treats the groups array as "at least one overlap").
- Gate functions: `requireAdminPage`, `requireSuperAdminPage`, `requireAdminApi`.

**The access matrix is enforced, not documented here.**
`src/lib/authz-guard.test.ts` (part of `npm test`) scans every
`app/api/**/route.ts` handler and `app/**/page.tsx` and asserts each is gated as
declared in its `API_EXPECT`/`PAGE_EXPECT` maps. A new route/page that isn't
listed **fails the test**, so "what is public" lives in that file, not in a table
that can go stale. The single intentional hole, `PATCH /api/member` (G1), is
pinned in `KNOWN_UNAUTHENTICATED`; adding its gate turns the test red until you
move the entry to `"protected"`. Read `authz-guard.test.ts` for the live matrix.

## 5. Local ↔ AWS contract (verified resources)

All values come from `.env` and were confirmed to exist in the account on
2026-12-12. `.env` is gitignored and contains **live secrets** — never commit it,
never paste its values into PRs/logs. `.env.example` documents the required keys.

| Env var | Value | AWS resource | Verified |
|---|---|---|---|
| `AWS_REGION` | `ap-southeast-1` | region for all calls | — |
| `DYNAMODB_TABLE_NAME` | `arcus-qr-event-logger` | DynamoDB table | ✅ PK/SK HASH/RANGE; GSI1/GSI3/GSI4 ACTIVE; 2,167 items |
| `COGNITO_USER_POOL_ID` | `ap-southeast-1_iP3iNSRIf` | Cognito user pool `arcus-attendance-system-users` | ✅ |
| `COGNITO_CLIENT_ID` | `7v3i9m702mslmdrqss7vpis4ul` | App client `arcus-attendance-system` | ✅ OAuth flow = `code`, scopes `openid email` |
| `COGNITO_CLIENT_SECRET` | *(secret)* | confidential client | ✅ Basic-auth at token endpoint |
| `COGNITO_DOMAIN` | `ap-southeast-1ehvuifdqo.auth.ap-southeast-1.amazoncognito.com` | Hosted UI login host | ✅ `/oauth2/token` responds (400 = host exists, expects POST) |
| `COGNITO_ADMIN_GROUP` | `admin` | Cognito group | ✅ group exists |
| `COGNITO_SUPER_ADMIN_GROUP` | `super-admin` | Cognito group | ✅ group exists |
| `APP_BASE_URL` | `http://localhost:3000` | derives `redirectUri`/`logoutUri` | — |
| `COGNITO_ACTION_QUEUE_URL` | `sqs.../cognito-actions.fifo` | SQS FIFO queue | ✅ exists (`FifoQueue=true`), **not referenced in `src`** (G5) |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | *(secrets)* | IAM user `jedrickocenar` | ✅ `sts get-caller-identity` succeeds |

- The **DynamoDB client uses the default credential chain** (`new
  DynamoDBClient({})`, `client.ts`); it picks up the `AWS_*` env vars. There is no
  IAM role / SigV4-per-request config to plan around — just long-lived keys in
  `.env` (and in the AWS CLI profile used by the Python scripts).
- Deploy targets: app clients register callback URLs for `localhost:3000`,
  several `*.vercel.app` domains, and a CloudFront distribution
  (`d84l1y8p4kdic.cloudfront.net`). See G6 for the sign-out mismatch on non-local
  hosts.

## 6. Out-of-band Python scripts (`scripts/`)

These mutate the **same production table** from a laptop via boto3, outside the
app. Both read `.env` (or flags) for table/region/credentials and validate the
table is PK=HASH/SK=RANGE first.

- **`insert_arcus_organization.py`** — idempotently upserts the single canonical
  Organization item for **"AWS Student Builder Group — Arcus"**, hardcoded UUID
  `d0f409ec-9be8-4387-b814-8a5eed2cac8a`. Writes PK/SK=`ORGANIZATION#<uuid>`,
  GSI4PK/GSI4SK, `organization_id`, `org_name`, `normalized_org_name`. Condition:
  creates only if absent or `organization_id` matches. **Note the em-dash (—) in
  the name** — normalization/dedup depends on exact bytes.
- **`backfill_arcus_organization_v2.py`** — **dry-run by default; `--apply`
  writes.** Scans every Member (`begins_with(PK,"MEMBER#") AND PK=SK`), then per
  member in a `transact_write_items`: (1) ConditionCheck the Arcus Org exists, (2)
  set `current_organization` on the Member, (3) **create the `Organization Member`
  relationship item** (PK=`ORGANIZATION#<uuid>`, SK=`MEMBER#<id>`). This is the
  **only** writer of relationship items in the system (G3). Concurrency via
  `--workers` (1–25). Requires the org item to exist first.

## 7. Capability trace (endpoint → lib → item)

- **Auth** → §4. Code: `src/app/api/auth/*`, `src/lib/auth/*`.
- **Register member** `POST /api/forms` → `parseMemberRegistrationInput`
  (`member-registration.ts`) → `registerMember` (`members.ts`) → **Member** Put
  (single-item transaction, `attribute_not_exists(PK)`; up to 3 retry loops).
  Existing member → `409 "use Retrieve"`.
- **Retrieve QR** `GET /api/retrieve?student_id=` → `getMember` → returns
  `registered` + `current_organization` so the client can re-render the QR.
- **Change org** `PATCH /api/member {student_id, organization_id}` →
  `updateMemberCurrentOrganization` → Member Update `SET current_organization`
  (validates org exists first). **No auth** (G1).
- **Lookup member** `GET /api/member?student_id=` (admin) → `getMember` (also
  falls back to a raw-key get) → returns full Member.
- **Check in / out** `POST /api/checkin {eventId, student_id, mode, ...}` (admin)
  → `checkIn` (TransactWrite Put **Attendance** `attribute_not_exists(PK)`;
  duplicate → `409`, unknown member → `404`) / `recordLeave` (Update `SET leftAt`,
  `attribute_exists(PK)` → `404` if not checked in).
- **Events** `GET/POST /api/events` (admin), `DELETE /api/events/[id]` →
  `getEvents`/`createEvent`/`deleteEvent` (**Event** item + GSI1/GSI3 keys).
  `getEvents(org)` prefers a GSI3 query and **falls back to a full GSI1 scan +
  in-memory filter** if the index is missing (`isMissingIndex`).
- **Attendance export** `GET /api/events/[id]/checkins` (admin) →
  `listEventCheckIns` (query PK=EVENT, begins_with SK="MEMBER#", + BatchGet
  members) → CSV (default) or JSON (`?format=json`).
- **Organizations** `GET /api/organizations` (public) → `listOrganizations`
  (GSI4). `POST` (admin) → CSV/name → `upsertOrganizations` (dedupe on
  normalized name, chunked by 10; rejects UUID collisions with
  `OrganizationImportError`). CSV parsing/validation: `src/lib/organization-csv.ts`
  (max 1 MB file).

## 8. Known gotchas / code-vs-doc mismatches

These are the things most likely to bite during planning. Each was observed in
code, not assumed.

- **G1 — `PATCH /api/member` is unauthenticated** (the proxy exempts it and the
  handler gates only `GET`). Anyone can set any member's `current_organization`.
  This is now pinned in `authz-guard.test.ts` `KNOWN_UNAUTHENTICATED`, so the
  fact can't drift and fixing it fails the test until you update the list.
  **Open decision (not code-settleable):** is an anonymous org-change acceptable
  for your threat model? If not, add `requireAdminApi()` to `PATCH` and move the
  entry to `API_EXPECT["/api/member PATCH"] = "protected"`.
- **G2 — Public surfaces are intentional and enforced.** The current public set
  lives in `authz-guard.test.ts` `API_EXPECT` (not re-listed here). A new ungated
  route fails the guard. The **non-enforced** risk: `GET /api/retrieve` leaks a
  student's `current_organization` to anyone who knows a student number
  (enumeration / privacy). Weigh that when adding endpoints near it.
- **G3 — `Organization Member` relationship items are orphaned from the app.**
  `dynamodb-item-structure.txt` §5 says registration "writes this item ... in one
  transaction" and attendance "condition-checks this relationship" — **neither is
  true in code.** `registerMember` writes only the Member item; `checkIn` only
  checks the Member exists (no org-relationship ConditionCheck). The only writer
  is `backfill_arcus_organization_v2.py`. So membership data is only as fresh as
  the last backfill, and org-member joins can silently be missing/stale. Plan
  around this, don't trust the txt.
- **G4 — Optimistic concurrency is described but not implemented.** The doc
  claims re-registration "increments `registration_version`" and "removes stale
  organization memberships". `planMemberRegistration` (`member-registration.ts`)
  returns `exists` whenever a version already exists and always sets
  `registration_version: 1`, `staleOrganizationIds: []`. There is **no
  re-register path** — a second registration of the same student returns `409`.
- **G5 — SQS FIFO `cognito-actions.fifo` exists in AWS + `.env` but no `src`
  code references it.** It belongs to the out-of-repo `arcus-cognito-queue`
  stack (a Lambda consumer buffering rate-limited Cognito ops). Don't expect the
  Next app to enqueue/dequeue; changes to Cognito throttling live elsewhere.
- **G6 — Cognito sign-out URL mismatch for non-local deploys.** Registered
  `LogoutURLs` include `localhost:3000/` but the two vercel entries in the
  logout list are `/api/auth/callback` (wrong shape), and
  `uni-event-attendance-system.vercel.app/` is a registered **callback** but not
  a registered **sign-out** URL. `config.ts` derives `logoutUri = APP_BASE_URL/`,
  so logging out from that host won't match a registered sign-out URL and Cognito
  will reject the `/logout`. Fix the app client before relying on prod logout.
- **G7 — `dynamodb-item-structure.txt` is partly aspirational.** It documents a
  `crypto_key` attribute (org `updateOrganization` does `REMOVE crypto_key`) and a
  GSI4 "TODO" that are inconsistent with current behavior. Read it as history,
  not spec; the code and the live table are authoritative.
- **G8 — `node_modules` is not installed here.** I could not run `next dev` or
  read `generate-agent-files.js`, so the claim that `next dev` regenerates the
  top block (§BEGIN/END marker) is **unverified locally**. Until checked, keep
  all planning content **below the `<!-- END:nextjs-agent-rules -->` marker** so
  any regeneration can't clobber it.
- **G9 — Stale package name** `scan-to-pdf` (§1). Ignore it in scripts/CI.
- **G10 — `getEvents(organization)` fallback scans all events** (`queryAllEvents`
  over GSI1) then filters in memory when the GSI3 query throws a missing-index
  error. Fine at current scale (2k items, mostly members); revisit if event
  count grows.

## 9. Planning checklist (use with me)

Before designing a feature, decide against these:
1. **Authz:** pick the gate, then declare it in `authz-guard.test.ts`
   (`API_EXPECT`/`PAGE_EXPECT`). An undeclared route/page fails `npm test`, so
   the matrix can't silently drift. New `/api/*` routes are still **public by
   default** unless you add a `proxy.ts` matcher entry **and** a `require*` call.
2. **Data:** which of the 5 entity types / which GSI does it touch? Remember
   org-member relationships aren't maintained by the app (G3).
3. **AWS side-effects:** does it need a new Cognito group, table attribute, or
   GSI? Those are console-managed — list them as explicit infra steps.
4. **Scripts:** does it change org/member shape that the Python backfill assumes?
5. **Verification:** re-run the §5 CLI checks after any infra change; the doc is
   a snapshot, drift is real.

## 10. Re-verify commands (read-only)

```bash
aws sts get-caller-identity
aws dynamodb describe-table --region ap-southeast-1 --table-name arcus-qr-event-logger \
  --query 'Table.GlobalSecondaryIndexes[].{name:IndexName,status:IndexStatus}'
aws cognito-idp list-groups --region ap-southeast-1 --user-pool-id ap-southeast-1_iP3iNSRIf \
  --query 'Groups[].GroupName'
aws cognito-idp describe-user-pool-client --region ap-southeast-1 \
  --user-pool-id ap-southeast-1_iP3iNSRIf --client-id 7v3i9m702mslmdrqss7vpis4ul \
  --query 'UserPoolClient.{cb:CallbackURLs,logout:LogoutURLs,oauth:AllowedOAuthFlows}'
```
