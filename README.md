# ReconcileOS

ReconcileOS is an enterprise-oriented financial reconciliation platform for finance teams to compare internal ledger transactions with bank statements, investigate discrepancies, and maintain an auditable approval trail.

## Users

- Organization owners and administrators manage members and access.
- Accountants import statements and reconcile transactions.
- Finance managers review and approve reconciliation work.
- Auditors review audit records.

## Core workflow

1. Register an organization workspace and owner account.
2. Import a bank statement as CSV and validate each row.
3. Record or import internal ledger transactions.
4. Run matching using transaction references, dates, and exact amounts.
5. Review unmatched and ambiguous transactions.
6. Resolve exceptions with documented reasons and approval.
7. Export reconciliation summaries and review audit events.

## Technology

- React + TypeScript frontend.
- Node.js + Express + TypeScript API.
- Zod 4 runtime validation for API inputs.
- PostgreSQL with Prisma ORM 7.10.1 for legacy routes and Prisma ORM 8 for migrated routes, using typed ESM clients and the `pg` driver.
- Prisma CLI configuration is isolated in `apps/api/prisma.config.ts`; existing SQL migrations and PostgreSQL RLS policies remain the source of database changes.
- PostgreSQL Row-Level Security for tenant isolation.
- Database-backed opaque sessions, scrypt password hashing, organization membership checks, and role-based access control.
- Background processing for statement imports and matching (planned).

## Implemented API foundation

- `POST /api/v1/auth/register` — create owner, organization, membership and session.
- `POST /api/v1/auth/login` — authenticate and issue an HttpOnly session cookie.
- `POST /api/v1/auth/logout` — revoke the current session.
- `GET /api/v1/auth/me` — return the authenticated profile.
- `GET /api/v1/organizations/:organizationId/context` — verify membership and return role permissions.
- `GET /api/v1/organizations/:organizationId/members` — OWNER/ADMIN-only member listing.
- `GET/POST /api/v1/organizations/:organizationId/ledger-accounts` — list/create tenant-owned ledger accounts.
- `GET/POST /api/v1/organizations/:organizationId/ledger-transactions` — list/create internal transactions.

Ledger writes require OWNER, ADMIN, FINANCE_MANAGER or ACCOUNTANT; AUDITOR is read-only. Amounts use signed, nonzero PostgreSQL BIGINT minor units encoded as decimal strings in JSON (never floating point). Currency must match the active ledger account. Optional source keys are unique per organization; duplicate submissions return 409. Lists use UUID keyset pagination (limit 1–100, default 25). Creation and its audit event share a database transaction.

- `GET/POST /api/v1/organizations/:organizationId/bank-accounts` — list/create bank accounts. Listing accepts `limit` (1–100, default 25) and UUID `cursor`, returning `accounts` and `nextCursor` for keyset pagination.
- `POST /api/v1/organizations/:organizationId/bank-accounts/:bankAccountId/statement-imports` — submit a bounded CSV payload.
- `GET /api/v1/organizations/:organizationId/statement-imports` — list imports with `limit` (1–100, default 25), UUID `cursor`, and `nextCursor` keyset pagination.

CSV JSON payload: `{"fileName":"statement.csv","csv":"transactionDate,description,amountMinor,currency,externalReference\n2026-12-30,Payment,-150050,INR,ref1"}`. The parser supports quoted fields and escaped quotes, but rejects multiline fields. Maximum 500,000 characters and 2,000 data rows; global JSON body limit is 1 MB. SHA-256 of exact UTF-8 content is unique per organization; renamed duplicate content returns 409. Validated lines, completed import metadata and audit event commit atomically. This initial synchronous endpoint does not persist raw files or implement a background worker; it is not a general-purpose large-file upload service. Use synthetic data only.

## Security notes

Sessions store only hashes of random tokens. Cookies are HttpOnly and SameSite=Lax, with Secure enabled in production. Authentication endpoints use an atomic PostgreSQL-backed rate-limit store shared by API instances using the same database. The store requires the committed rate-limit migration and the runtime database role needs SELECT, INSERT, UPDATE and DELETE on its dedicated counter table. Use a non-superuser application DB role without BYPASSRLS. Email verification, password reset, MFA, and production deployment are not implemented.

## Current delivery status

The repository contains a working PERN application foundation and implemented core finance workflows: authentication and RBAC, tenant-scoped ledger and bank accounts, bounded CSV statement imports, automatic and manual reconciliation, exception review, audit history, reporting endpoints, and a React workspace. PostgreSQL migrations/RLS, API contract discovery, and GitHub Actions quality checks are also present.

This is **not yet a production-ready financial system**. Multi-instance rate limiting, complete Prisma 8 migration, end-to-end browser coverage, structured operational logging, container packaging, production deployment, and a repeatable synthetic demo seed still need completion and verification. Read [the delivery roadmap](docs/roadmap.md) and [release readiness checklist](docs/release-readiness.md) before treating any milestone as done. Use synthetic data only; do not process real bank or customer financial data.


### Reconciliation matching (rule version 1)

`POST /api/v1/organizations/:organizationId/reconciliation-runs` accepts
`{"importId":"<uuid>","ledgerAccountId":"<uuid>"}`. The import must be completed,
the ledger account active, and currencies identical. Each import can be processed once.
Unique one-to-one candidates matching exact signed minor amount, currency, date and
non-conflicting references are confirmed automatically. Multiple candidates become
AMBIGUOUS_MATCH exceptions; missing statement candidates become UNMATCHED_STATEMENT
exceptions. Pending unmatched ledger records remain pending for future imports.
The synchronous limit is 500 statement lines and 500 pending ledger records per scope.

`POST /api/v1/organizations/:organizationId/reconciliation-matches/manual` accepts
`{"statementLineId":"<uuid>","ledgerTransactionId":"<uuid>","reason":"Reviewed supporting documents"}`.
Manual matches require same currency, a pending ledger record and an unclaimed statement
line. They may override amount/date differences and record the reason in audit history.
Reconciliation writers serialize per organization using a transaction-scoped advisory
lock. Only use synthetic financial data in development. Background processing, run-result
listing, exception approval workflow and database-enforced one-to-one constraints remain
future work; direct database writes outside the reconciliation service are not protected
by the service-level conflict check.


### Exception review API

- GET `/api/v1/organizations/:organizationId/reconciliation-exceptions`
- GET `/api/v1/organizations/:organizationId/reconciliation-exceptions/:exceptionId`
- POST `/api/v1/organizations/:organizationId/reconciliation-exceptions/:exceptionId/decision`

Decision body: `{"decision":"APPROVE","comment":"Reviewed supporting evidence"}`.
OWNER, ADMIN and FINANCE_MANAGER may decide exceptions created by another user.
APPROVE records an approval and waives the exception; REJECT records a rejection
and leaves the exception in review. Waiver does not mark a transaction matched.
Closed decisions cannot be repeated. All decisions and audit events are atomic.
Pending approval requests, notifications and automatic assignment remain unimplemented.


### Reconciliation reporting

Authenticated organization members can read:

| GET endpoint suffix | Purpose |
| --- | --- |
| `/reconciliation-runs` | Paginated run history |
| `/reconciliation-runs/:runId` | Run details and original summary |
| `/reconciliation-runs/:runId/matches` | Paginated matches and rule explanations |
| `/reconciliation-unmatched-ledger` | Pending ledger transactions, optional accountId |
| `/reconciliation-dashboard` | Current run, match and exception counts, pending net amounts by currency |

All suffixes use the `/api/v1/organizations/:organizationId` prefix.
Pagination accepts limit (1–100) and cursor (UUID), ordered by UUID rather than
chronology. Monetary totals are signed decimal strings in minor units, never combined
across currencies. Run summaries are historical snapshots, whereas dashboard counts
are current. Dashboard queries currently use default database isolation; counts may
reflect slightly different moments under concurrent writes. Date filters, chronological
pagination, exports, aging buckets and database snapshot consistency are future work.


### API contract

OpenAPI 3.1 JSON: `GET /api/v1/openapi.json`
Local documentation index: `GET /api/v1/docs`

The contract currently documents endpoint discovery, cookie authentication, pagination
and generic request/response envelopes. It is not a fully typed client-generation
contract: detailed endpoint-specific schemas, examples, Swagger UI and independent
OpenAPI validator integration remain future work. HTTP malformed JSON returns 400;
oversized request bodies return 413. Development docs load no external scripts.


### Reconciliation workspace UI

The React application now provides ledger account and transaction forms, bank account
creation, CSV statement import, reconciliation run creation, run history, confirmed-match
inspection, pending-ledger review and manual matching. Statement lines are available through
`GET /api/v1/organizations/:organizationId/statement-imports/:importId/lines`.
Manual matches require a reason and are audited. Matching and statement retrieval remain
bounded to the API's documented synchronous/import limits; cursor-based UI pagination,
advanced filters, richer statement-to-ledger comparison, and browser E2E coverage remain
future work.


### Exception and approval management UI

The workspace includes an exception queue with status filtering, a dedicated approval
inbox, exception detail, maker-checker-aware approve/reject controls, approval history,
and audit event history. Exception details return up to 100 audit events in ascending
event time. Only OWNER, ADMIN, and FINANCE_MANAGER can decide; the creator is blocked
from reviewing their own exception. Approving waives the exception but deliberately does
not mark the underlying financial transaction as reconciled. Rejected decisions return
the exception to IN_REVIEW. The queue currently displays the first API page; cursor-based
load-more, actor display names, and browser E2E coverage remain planned improvements.


## Containerized local development

Requirements: Docker Engine with the Compose plugin. From the repository root:

~~~sh
docker compose up --build
~~~

Open the React workspace at http://localhost:5173, the API health endpoint at http://localhost:4000/api/v1/health, and the OpenAPI JSON at http://localhost:4000/api/v1/openapi.json. Compose waits for PostgreSQL health, then the API container generates both Prisma clients, applies committed migrations, emits the Prisma 8 contract and starts the API. The web container proxies `/api` requests to the API service over the Compose network.

The default database password is intentionally a local-development convenience. Set `POSTGRES_PASSWORD` in a local, untracked `.env` file before starting if desired. Data persists in the `reconcileos-postgres` named volume. To reset this local database, run `docker compose down -v` (this permanently deletes the volume's data).

**Local development only:** this Compose setup uses the database owner account for migrations and API access, runs the API in development mode so cookies work over localhost HTTP, and publishes development ports on loopback. It is not a production deployment template. Production requires separate migration/runtime roles, TLS, secret management, backups, shared rate limiting, and operational monitoring.

## Database development setup

Use Node.js 22.18 or newer and PostgreSQL 15 or newer. Set `DATABASE_URL` to a PostgreSQL connection string, then generate the typed client before typechecking or building:

```sh
npm install
npm run db:generate --workspace @reconcileos/api
npm run db:migrate:deploy --workspace @reconcileos/api
npm run typecheck
npm run build
npm test
```

The Prisma PostgreSQL driver adapter uses a bounded connection pool with an explicit connection timeout. Run migrations with a dedicated migration-owner database role; the runtime application role should remain non-owner and must not have `BYPASSRLS`. The generated client is not committed and is recreated by the generation command and CI.


### Prisma 8 route migration status

Prisma ORM 8 runs beside Prisma ORM 7 during the incremental migration. The authenticated `GET /api/v1/auth/me` profile read, ledger account listing and creation, and ledger transaction listing endpoints now use the Prisma 8 typed ORM client. Ledger account creation writes the account and its audit event in one Prisma 8 transaction with tenant RLS context set on that same connection; unique-code conflicts continue to return HTTP 409. Both ledger reads set `app.current_organization_id` inside the same Prisma 8 transaction as the query, preserving PostgreSQL RLS context, and retain UUID keyset pagination. Transaction listing also supports an optional `accountId` filter and serializes BIGINT amounts as exact decimal strings. Ledger transaction creation validates account state and currency, writes the transaction and audit event atomically, and maps PostgreSQL unique violations to HTTP 409. Bank account listing retains tenant-scoped UUID keyset pagination. Integration coverage checks multi-page results, account filtering, empty results and cross-organization access rejection. Other API routes and the existing Prisma 7 migration workflow remain unchanged until each route has been migrated and verified.

Bank account creation has also migrated to the Prisma 8 typed ORM client. The bank account row and `bank_account.created` audit event are committed atomically with tenant RLS context set on the same transaction connection. PostgreSQL unique-constraint violations map to HTTP 409; integration tests cover duplicate and concurrent creation, and verify failed duplicates do not create extra audit events.


Statement import listing and statement-line retrieval now also use the Prisma 8 typed ORM client. Both operations establish the organization RLS context inside the same transaction as their tenant-scoped reads; line retrieval preserves the 2,000-row bound and exact decimal-string serialization for BIGINT amounts. The statement-line endpoint returns 404 when the import does not belong to the active organization. The CSV import write path also uses Prisma 8: active bank-account lookup, statement metadata, each validated statement line, and the audit event execute in one tenant-scoped transaction. Invalid CSV returns 422, missing or inactive bank accounts return 404, and duplicate content returns 409. The transaction ensures no partial statement or audit record is committed if any line write fails.
