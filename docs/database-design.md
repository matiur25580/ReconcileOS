# Database design

The Prisma model defines the core reconciliation domain: organizations and memberships, users and sessions, ledger accounts and transactions, bank accounts and statement imports, normalized statement lines, reconciliation runs and match suggestions, exceptions, approvals, and audit events.

## Design rules

- PostgreSQL is the transactional source of truth; Prisma provides typed access.
- Every tenant-owned row carries organization_id. Derive tenant scope from a verified authenticated membership, never directly from a client-supplied organization ID.
- PostgreSQL Row-Level Security (RLS) protects organizations and every organization-owned domain table. A missing tenant context sees no tenant rows; read and write policies compare the row's organization ID with the transaction-local app.current_organization_id setting.
- Set tenant context only through withOrganizationContext after authentication and membership verification. It uses PostgreSQL set_config(..., true) inside a Prisma interactive transaction, so the setting is reset at transaction end and cannot leak through pooled connections. All tenant-owned queries and writes must use the transaction client passed to that callback.
- The application database role must be a non-superuser, must not have BYPASSRLS, and must not own the protected tables. Use a separate migration/owner credential for schema changes. PostgreSQL superusers and roles with BYPASSRLS can bypass RLS.
- RLS does not replace authorization. Enforce membership, role permissions, and business rules in the service layer. Never expose arbitrary SQL or tenant-context selection to an untrusted client.
- Foreign keys ensure referenced rows exist, but service-layer checks must also ensure linked rows belong to the same organization.
- Monetary values use signed BIGINT minor units and a separate ISO-4217 currency code. Never use floating-point arithmetic for money. Serialize BigInt values as decimal strings in JSON.
- Business dates use PostgreSQL DATE; operational timestamps use TIMESTAMPTZ(6).
- Statement imports are idempotent per organization using a file checksum. Statement rows are unique by import and line number.
- Match suggestions retain a confidence score and explanation; they require an authorized human confirmation.
- Audit events are append-only at the database privilege layer: the CI application role receives SELECT/INSERT only on audit_events. The runtime role must retain that restriction; migration metadata must remain inaccessible to the application role.
- User accounts are global identities. Session rows store only SHA-256 hashes of cryptographically random bearer tokens; raw session tokens are returned only in HttpOnly cookies. Sessions expire and are deleted on logout.

## Authentication and authorization

Registration creates the user, organization, OWNER membership, and session in one database transaction. The transaction sets the new organization ID as the local RLS context before inserting organization and membership rows.

Authentication resolves the opaque session cookie using its SHA-256 hash and an unexpired session record. Organization access requires a membership lookup under that organization's RLS context. The organization ID supplied in the URL selects the tenant but is not itself authorization. Role middleware checks the verified membership before privileged routes.

Roles:

| Role | Intended permissions |
| --- | --- |
| OWNER | Organization administration, member administration, finance read/write, approvals, audit read |
| ADMIN | Member administration, finance read/write, approvals, audit read |
| FINANCE_MANAGER | Finance read/write, approvals, audit read |
| ACCOUNTANT | Finance read/write |
| AUDITOR | Finance read and audit read; no write or approval |

## Tenant transaction example

Call withOrganizationContext(prisma, verifiedMembership.organizationId, async (tx) => tx.ledgerTransaction.findMany(...)).

The helper's organization ID must come from server-side authentication and membership verification. Do not accept it as proof of access merely because it appears in a request header, URL, or body.

## Migration workflow

Migrations are applied in order using prisma migrate deploy. The latest authentication migration creates the sessions table; sessions are not tenant-owned and are accessible only to the trusted application database role.

For local development, configure an owner/migration DATABASE_URL in .env and run:

    npm run db:generate --workspace @reconcileos/api
    npm run db:migrate:deploy --workspace @reconcileos/api

For future schema changes, create a new reviewed migration with npm run db:migrate:dev --workspace @reconcileos/api -- --name descriptive_change, inspect and commit the generated SQL, and verify it through CI. Never edit an already-applied migration; create a forward migration instead. Never run migrations against production without a reviewed change, backup, and recovery plan.

## Database integration tests

CI provisions PostgreSQL, applies committed migrations with the migration credential, grants least-privilege access to a separate non-owner application role, then runs tests using that role. Tests verify RLS isolation, BIGINT precision, duplicate constraints, registration, login session cookies, membership denial, role restrictions, logout revocation, and cross-origin mutation rejection.

The current API is an implementation baseline, not a complete identity product. Email verification, password reset, MFA, invitations, account recovery, session rotation/revocation on credential changes, shared distributed rate limiting, and production secret/role provisioning remain release requirements.

## Reconciliation integrity and security hardening

The forward migration `20261231030000_confirmed_match_uniqueness` adds two PostgreSQL
partial unique indexes: a statement line can appear in at most one CONFIRMED match per
organization, and a ledger transaction can appear in at most one CONFIRMED match per
organization. Non-confirmed historical/review records are not constrained by these
indexes. Application writes also take an organization-scoped transaction advisory lock;
the database indexes are the final integrity boundary if another writer bypasses that
service path.

Password verification uses scrypt with fixed, bounded parameters. Unknown-account login
uses a syntactically valid dummy scrypt record so the password derivation path is still
executed before returning the same generic 401 response. Stored hash parameters and
hex-encoded salt/key lengths are validated before invoking scrypt.

The integration suite covers two simultaneous manual-match requests for the same pair
(one succeeds and the other receives a conflict), database rejection of duplicate
confirmed matches, unknown-account login, and baseline Helmet response headers. The
CI workflow runs schema validation, migration deployment/status, restricted-role
connectivity, TypeScript checks, builds, unit tests, and PostgreSQL/RLS integration tests.

Operational follow-ups before production include a shared rate-limit store for multiple
API instances, browser-level E2E coverage, dependency vulnerability remediation, managed
secret rotation, backups/restore drills, and load/concurrency testing at realistic scale.
