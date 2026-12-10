# Arcus Attendance

Arcus Attendance runs check-in for AWS SBG Mapua University Makati events.
Members register and get a QR code that encodes their student number.
An admin scans that QR code, and the server reads and writes the member, event, and attendance records in AWS DynamoDB.

The npm package name is `scan-to-pdf`. The name is historical; the app no longer exports PDFs.

## Pages

Registration and retrieval are public. Scanner and admin pages require a signed-in Cognito account.

- `/` — Student registration. On success the page shows the member QR code.
- `/retrieve` — Look up a registration by student number and re-display its QR code. Also used to update a member's organization.
- `/scanner` — Admin only. QR scan, member lookup, event select, and live attendance log (check-in and check-out).
- `/addevent` — Super-admin only. Create an event tied to an organization.
- `/organizations` — Super-admin only. Import and manage the organization registry from CSV.
- `/forbidden` — Shown when a signed-in account is not in the required admin group.

## Authentication

Sign-in uses Amazon Cognito (Hosted UI) with the authorization code grant and PKCE.
The browser never sees the client secret.

- `/api/auth/login` redirects to the Cognito hosted login page.
- `/api/auth/callback` exchanges the code for tokens and stores them in HTTP-only cookies.
- `/api/auth/refresh` renews the access token from the refresh token.
- `/api/auth/logout` clears the cookies and signs out at Cognito.

Access is role-based. Cognito groups decide what an account can reach.

- The admin group can open `/scanner` and call the admin APIs.
- The super-admin group (default name `super-admin`) can also open `/addevent` and `/organizations`.
- Super-admin is a superset of admin; an existing admin login is unaffected.

Organization is a data attribute on events and members, not a security boundary. Any admin can run events for any organization.

These environment variables configure authentication. Copy `.env.example` to `.env` and enter values.

- `COGNITO_USER_POOL_ID`
- `COGNITO_CLIENT_ID`
- `COGNITO_CLIENT_SECRET`
- `COGNITO_DOMAIN` — the hosted login host only, e.g. `my-app.auth.ap-southeast-1.amazoncognito.com`
- `COGNITO_ADMIN_GROUP` — the group allowed on `/scanner`
- `COGNITO_SUPER_ADMIN_GROUP` — the group with full admin access (defaults to `super-admin`)
- `APP_BASE_URL` — e.g. `http://localhost:3000`

Register these exact URLs on the Cognito app client:

- Allowed callback URL: `{APP_BASE_URL}/api/auth/callback`
- Allowed sign-out URL: `{APP_BASE_URL}/`

## How the app reaches DynamoDB

The browser does not connect to DynamoDB.
Pages and admin components call the Next.js routes under `src/app/api/`.
Those routes run on the server and read or write the table.

The server creates `DynamoDBClient` with an empty config object (`src/lib/dynamodb/client.ts`).
The AWS SDK then reads credentials from the process environment.

These environment variables are required.

- `AWS_REGION`
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `DYNAMODB_TABLE_NAME`

### API routes

- `POST /api/forms` — register a member (writes the member and organization-membership items).
- `GET /api/retrieve?student_id=...` — look up a registration and its organizations.
- `GET /api/member?student_id=...` — read a member during scanning. Admin only.
- `PATCH /api/member` — update a member's current organization or add organizations. Admin only.
- `POST /api/checkin` — record a check-in or a check-out. Admin only.
- `GET`/`POST /api/events` — list events (optionally by organization) or create one. Admin only.
- `GET`/`DELETE /api/events/[eventId]` — read or delete one event. `GET /api/events/[eventId]/checkins` lists its attendance log. Admin only.
- `GET`/`POST /api/organizations` — list the registry or import organizations from CSV. POST is admin only.

## DynamoDB data structure

The app uses one table. Each item has a composite key.

- **PK** (partition key) groups related items.
- **SK** (sort key) identifies one item within that group.

The prefix before `#` marks the item type. Example: `MEMBER#` or `EVENT#`.
Key helpers live in `src/store/dynamodb-keys.ts`.

The app reads and writes all four item types below.

### Member item

The registration form writes this item; the scanner reads it.
The QR code encodes the student number, which is the key.

- `PK` / `SK`: `MEMBER#(student_id)`
- `full_name`, `student_id`, `course`, `department`
- `current_organization`: the organization UUID the member belongs to
- `registration_version`: set on creation; a second registration for the same student number is rejected

The student number has a maximum length (`src/lib/students.ts`), enforced on both register and retrieve.

### Organization membership item

Written with the member when it joins an organization, so a member can belong to several (up to `MAX_MEMBER_ORGANIZATIONS`).

- `PK`: `ORGANIZATION#(uuid)`
- `SK`: `MEMBER#(student_id)`
- `organization_id`, `student_id`

### Organization item

The registry behind the organization dropdowns. The `/organizations` page creates or updates these from CSV; the optional second CSV column is the organization UUID (one is generated when omitted).

- `PK` / `SK`: `ORGANIZATION#(uuid)`
- `organization_id`, `org_name`, `normalized_org_name`

Dropdowns query a global secondary index named `GSI4`. Configure the index with `GSI4PK` as its partition key and `GSI4SK` as its sort key. Use an `ALL` projection, or an `INCLUDE` projection containing `org_name` and `normalized_org_name`.
Existing organization items must be backfilled with `GSI4PK`, `GSI4SK`, `organization_id`, and `normalized_org_name` before switching to the DynamoDB-backed registry. Helper scripts live in `scripts/`.

### Event item

The `/addevent` page writes this item; the scanner selects from it.

- `PK` / `SK`: `EVENT#(uuid)`
- `name`, `description`
- `GSI1PK` = `EVENT`, `GSI1SK` = create time in milliseconds (events ordered by time)
- `GSI3PK` = `ORGANIZATION`, `GSI3SK` = `ORGANIZATION#(uuid)` (events filtered by organization)

### Attendance item

The scanner writes this item on check-in and updates it on check-out. One item ties one member to one event.

- `PK`: `EVENT#(uuid)` of the selected event
- `SK`: `MEMBER#(student_id)` of the scanned member
- `full_name`, `student_id`, `course`, `department`, `member_organization`, `current_organization`
- `scannedAt` (display time), `timestamp` (milliseconds), `leftAt` (set on check-out)

A check-in for a member who is not part of the event's organization is rejected, as is a duplicate check-in.

## Local stores

Zustand stores (`src/store/`) hold data the app does not persist to DynamoDB.

- `useEventsStore` keeps the event list fetched from the server. Only the selected event and organization persist, in `localStorage` under `arcus-events-v2`.
- `useAttendanceStore` keeps the live attendance log in memory. A full page load clears it; records are backed by the server.
- `useStudentFormStore` builds the registration payload in memory.
- `useOrganizationsStore` caches the organization list fetched from the server.

## Tech stack

- **App framework:** Next.js 16, React 19, TypeScript
- **UI:** Tailwind CSS v4, coss UI on Base UI (`src/components/ui/`)
- **QR scan:** `html5-qrcode` (camera), `qr-scanner` (image file)
- **QR generate:** `qrcode`
- **Database:** AWS DynamoDB (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`), read and write
- **Auth:** Amazon Cognito via `aws-jwt-verify`
- **CSV import:** `csv-parse`
- **Client state:** Zustand
- **Icons:** `lucide-react`

## Project structure

```text
arcus-attendance-system/
├── .env.example
├── public/
│   └── test-qrs/                 # Sample QR images
├── scripts/                      # DynamoDB backfill / insert helpers
├── src/
│   ├── app/
│   │   ├── page.tsx              # Registration (`/`)
│   │   ├── retrieve/page.tsx     # Retrieve QR (`/retrieve`)
│   │   ├── scanner/page.tsx      # Scanner (`/scanner`)
│   │   ├── addevent/page.tsx     # Add event (`/addevent`)
│   │   ├── organizations/page.tsx # Organization registry (`/organizations`)
│   │   ├── forbidden/page.tsx    # Access denied (`/forbidden`)
│   │   └── api/
│   │       ├── auth/             # login, callback, refresh, logout
│   │       ├── forms/            # register member
│   │       ├── retrieve/         # look up registration
│   │       ├── member/           # read / update member
│   │       ├── checkin/          # check-in and check-out
│   │       ├── events/           # list, create, read, delete, checkins
│   │       └── organizations/    # list and import organizations
│   ├── components/               # Pages, scanner, forms, header, UI primitives
│   ├── hooks/                    # use-qr-code, use-media-query
│   ├── store/                    # Zustand stores and DynamoDB key helpers
│   └── lib/
│       ├── auth/                 # Cognito config, session, token verification
│       └── dynamodb/             # client, members, events, attendance, organizations
├── package.json
└── tsconfig.json
```

## Run the app

1. Copy `.env.example` to `.env`.
2. Enter the AWS region, access keys, table name, and Cognito settings.
3. Install the packages.

```bash
npm install
```

4. Start the development server.

```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in a browser.

Edit files under `src/`. The development server reloads the app.

## Scripts

- `npm run dev` — start the development server.
- `npm run build` — create a production build.
- `npm run start` — serve the production build.
- `npm run lint` — run ESLint.
- `npm test` — run the unit tests (`merge-events`, `organization-csv`, `member-registration`).

## Attendee sign-up (no email verification)

Attendee accounts are created **confirmed** via the Cognito admin API (`AdminCreateUser` with `MessageAction=SUPPRESS`, followed by `AdminSetUserPassword` with `Permanent=true`). No confirmation email or code is involved, so sign-up never depends on Cognito's sandbox email cap. The register API returns `needsConfirmation:false`, and the auth dialog logs the attendee straight in and shows their QR ticket.

> Historical note: sign-up used to run through Cognito's `SignUp` (which emails a 6-digit code). That path was removed because the pool uses email-as-username, which forces verification, and the `COGNITO_DEFAULT` sender is capped at 50 recipients/day.

## Cognito SQS buffer (rate-limit protection)

Bursty, non-interactive Cognito calls (forgot password, resend confirmation, logout revoke) can be routed through an SQS FIFO queue drained by a single Lambda consumer. The consumer's reserved concurrency is the throttle cap, so a spike is absorbed by the queue and retried with backoff instead of tripping Cognito's `TooManyRequestsException`. Sign-up is deliberately excluded from the queue (see above); control which actions are buffered with `COGNITO_SQS_ACTIONS` in `.env`.

Interactive flows stay synchronous and are never queued: login, new-password challenge, token refresh, the per-request session lookup, and admin verification.

### Deploy the consumer (AWS SAM)

Requires the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).

```bash
npm run cognito-queue:build
npm run cognito-queue:deploy
```

The stack lives in `infra/` (`template.yaml` + `functions/cognito-consumer/handler.ts`). Pass the app's `COGNITO_CLIENT_ID` as a parameter; the consumer needs no client secret because the web app pre-computes each `SecretHash` and puts it in the message.

### Wire it up

1. Copy the stack output `CognitoActionQueueUrl` into `COGNITO_ACTION_QUEUE_URL` in `.env`.
2. Grant the web app's AWS identity `sqs:SendMessage` on that queue ARN.
3. Set `COGNITO_SQS_ACTIONS` to the actions you want buffered (default `signUp,forgotPassword,resendConfirmation,revoke`).

### Roll back per action

Remove an action's name from `COGNITO_SQS_ACTIONS`, or clear `COGNITO_ACTION_QUEUE_URL`, and that action calls Cognito directly again — no redeploy of the web app needed. A failed queue write also falls back to the direct call, so a misconfigured environment degrades to the previous behavior rather than erroring.

> Note: `signUp` places the chosen password on the queue. The queue should use server-side encryption (SSE-KMS) with the 1-hour retention already set in `template.yaml`. Exclude `signUp` from `COGNITO_SQS_ACTIONS` if that is not acceptable.
