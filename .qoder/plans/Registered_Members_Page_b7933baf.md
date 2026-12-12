# Registered Members Page

## Summary
New admin-side page `/members` with a count card + paginated table (Name / Student Number / Email). Data comes from a new server-only `listMembers` that does one paginated `ScanCommand` and returns all member rows plus a derived count; the client paginates in-memory. Email is already stored on every member item and is simply surfaced by extending the parser.

## Verified data facts (this session, read-only CLI, ap-southeast-1)
- Member count = **1225** (`Select COUNT`, `begins_with(PK,"MEMBER#") AND PK=SK`); scan sub-second.
- All 1225 members have a populated `email` (`attribute_not_exists(email)` = 0); e.g. `jmcerdon@mymail.mapua.edu.ph`. Cognito join not needed.
- `describe-table` ItemCount = 2203 (all entity types, eventually-consistent) — rejected as a count source.

## 1. DynamoDB layer — `src/lib/dynamodb/members.ts`
- Add `ScanCommand` to the `@aws-sdk/lib-dynamodb` import list.
- In `memberFromRecord` ([L225-L255](file:///d:/RR/Projects/uni-event-attendance-system/src/lib/dynamodb/members.ts#L225-L255)), read the attribute that is already dropped today:
  `email: typeof item.email === "string" ? item.email : ""`.
- Add an exported `listMembers(): Promise<Member[]>` that paginates a scan mirroring `listOrganizationRecords` ([organizations.ts#L197-L233](file:///d:/RR/Projects/uni-event-attendance-system/src/lib/dynamodb/organizations.ts#L197-L233)):
  - `KeyConditionExpression` none; use `FilterExpression: "begins_with(PK, :m) AND PK = SK"`, `ExpressionAttributeValues: { ":m": "MEMBER#" }`, `ProjectionExpression: "PK, SK, full_name, student_id, email"`.
  - Loop on `LastEvaluatedKey` via `ExclusiveStartKey` until exhausted; map each item through `memberFromRecord`; skip nulls.
  - Count is derived as `members.length` at the caller — no separate COUNT scan (single-scan decision).

## 2. Type — `src/store/member-item.ts`
- Add `email: string;` to the `Member` interface so `memberFromRecord`'s return type stays exhaustive. (`MemberDetails` in members.ts is `Omit<Member, ...>`, so registration input types are unaffected; `registerMember` spreads `...details` and is not required to write email.)

## 3. API route — `src/app/api/members/route.ts` (new)
- `export const dynamic = "force-dynamic";`
- `GET`: call `const unauthorized = await requireAdminApi(); if (unauthorized) return unauthorized;` (same shape as `/api/member` GET [route.ts#L10-L14](file:///d:/RR/Projects/uni-event-attendance-system/src/app/api/member/route.ts)).
- Guard `process.env.DYNAMODB_TABLE_NAME` (500 on missing), `const members = await listMembers();`, return `NextResponse.json({ count: members.length, members: members.map(m => ({ full_name, student_id, email })) }, { headers: { "Cache-Control": "no-store" } })`. Do not leak PK/SK to the client.
- try/catch -> 500 `{ error: "Failed to load members" }`.

## 4. Client store — `src/store/useMembersStore.ts` (new)
- Mirror [useOrganizationsStore.ts](file:///d:/RR/Projects/uni-event-attendance-system/src/store/useOrganizationsStore.ts): state `{ members, count, error, loaded, loading, loadMembers(force?) }`, `fetch("/api/members", { cache: "no-store" })`, reuse `readResponseJson`/`apiErrorMessage`/`requestErrorMessage` from `src/lib/request-errors.ts`, single-flight `activeLoad`.

## 5. Page component — `src/components/RegisteredMembers.tsx` (new, "use client")
- On mount `useEffect(() => loadMembers(), [])`; render loading (`AsyncLoadingOverlay`) / error / empty states.
- Count card: a `Card` ([ui/card.tsx](file:///d:/RR/Projects/uni-event-attendance-system/src/components/ui/card.tsx)) showing `count` as "Registered members / QR codes".
- Table below using `Table/TableHeader/TableBody/TableRow/TableHead/TableCell` from [ui/table.tsx](file:///d:/RR/Projects/uni-event-attendance-system/src/components/ui/table.tsx), columns Name / Student Number / Email.
- Client-side pagination over the loaded array (e.g. 25 rows/page) with prev/next buttons + "page X of Y"; no refetch per page.

## 6. Page — `src/app/members/page.tsx` (new)
- `await requireAdminPage("/members");` (covers admin AND super-admin), then render `<PageShell><AppHeader subtitle="Registered members" /><main ...><RegisteredMembers /></main></PageShell>`, matching [organizations/page.tsx](file:///d:/RR/Projects/uni-event-attendance-system/src/app/organizations/page.tsx).

## 7. Nav — `src/components/AppNav.tsx`
- Add `{ href: "/members", label: "Members" }` to `adminNavItems` ([L17-L21](file:///d:/RR/Projects/uni-event-attendance-system/src/components/AppNav.tsx#L17-L21)).

## 8. Middleware matcher — `src/proxy.ts`
- Add `"/members"`, `"/members/:path*"`, `"/api/members"`, `"/api/members/:path*"` to the `config.matcher` array ([L28-L43](file:///d:/RR/Projects/uni-event-attendance-system/src/proxy.ts#L28-L43)) so the cookie-presence gate applies (defense-in-depth; `requireAdminApi` remains the real authorization).

## 9. Authorization guard — `src/lib/authz-guard.test.ts`
- `PAGE_EXPECT`: add `"/members": "admin"` (the test asserts the page calls `requireAdminPage`).
- `API_EXPECT`: add `"/api/members GET": "protected"` (the test asserts the handler calls a `require*` gate). Without these, `npm test` fails on the undeclared surfaces.

## Test Plan / Exit Criteria
- `npm test` green — confirms `/members` and `/api/members GET` are declared and correctly gated, and no existing entry drifted.
- Cross-check count: the number in the card equals `aws dynamodb scan --select COUNT --filter-expression 'begins_with(PK, :m) AND PK = SK' --expression-attribute-values '{":m":{"S":"MEMBER#"}}' --no-cli-pager --query Count` (currently 1225).
- Cross-check rows: spot-check that the union of all table pages equals a CLI `scan` of the same filter (no dropped/duplicated pages) and that sum of page rows == count.
- Manual: sign in as `admin` (allowed) and as an unauthenticated user hitting `/api/members` directly (401/redirect via proxy, and `requireAdminApi` denies).

## Assumptions
- Full-scan-per-load is acceptable at 1225 members; revisit (GSI) only if the member set grows large (mirrors AGENTS.md G10 reasoning).
- Exposing all member emails to any admin/super-admin is within the existing threat model (admins already retrieve individual member records via `/api/member`).
