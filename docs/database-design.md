# Database design

The Prisma model defines the core reconciliation domain: organizations and memberships, ledger accounts and transactions, bank accounts and statement imports, normalized statement lines, reconciliation runs and match suggestions, exceptions, approvals, and audit events.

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

## Tenant transaction example

Call withOrganizationContext(prisma, verifiedMembership.organizationId, async (tx) => tx.ledgerTransaction.findMany(...)).

The helper's organization ID must come from server-side authentication and membership verification. Do not accept it as proof of access merely because it appears in a request header, URL, or body.

## Migration workflow

The initial migration is apps/api/prisma/migrations/20261230180000_init/migration.sql. The RLS migration is apps/api/prisma/migrations/20261230190000_tenant_row_level_security/migration.sql. CI applies both committed migrations to a fresh ephemeral PostgreSQL 16 database using prisma migrate deploy.

For local development, configure an owner/migration DATABASE_URL in .env and run:

    npm run db:generate --workspace @reconcileos/api
    npm run db:migrate:deploy --workspace @reconcileos/api

For future schema changes, create a new reviewed migration with npm run db:migrate:dev --workspace @reconcileos/api -- --name descriptive_change, inspect and commit the generated SQL, and verify it through CI. Never edit an already-applied migration; create a forward migration instead. Never run migrations against production without a reviewed change, backup, and recovery plan.

## Database integration tests

The PostgreSQL integration test runs against the restricted, non-superuser CI application role. It verifies that no tenant data is visible without a context, each tenant sees only its own organization and ledger rows, cross-tenant writes are rejected by RLS, BIGINT minor-unit values round-trip without precision loss, and duplicate memberships are rejected by the unique constraint.

The test runs when DATABASE_URL is configured and is skipped when no database URL is available. CI provisions an ephemeral PostgreSQL service, applies migrations with the migration credential, grants least-privilege access to a separate non-owner application role (excluding Prisma migration metadata and denying UPDATE/DELETE on audit_events), then runs database checks and tests using that role.

RLS is now covered for the current tenant-owned schema. Authentication, membership verification middleware, RBAC, service-wide adoption of withOrganizationContext, production credential provisioning, and audit-table immutability remain separate implementation and release requirements.
