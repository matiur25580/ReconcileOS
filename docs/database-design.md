# Database design

The initial Prisma model defines the core reconciliation domain: organizations and memberships, ledger accounts and transactions, bank accounts and statement imports, normalized statement lines, reconciliation runs and match suggestions, exceptions, approvals, and audit events.

## Design rules

- PostgreSQL is the transactional source of truth; Prisma provides typed access.
- Every tenant-owned row carries `organization_id`. Derive tenant scope from the authenticated membership, not a client-supplied organization ID. All service queries must include tenant scope.
- Foreign keys ensure referenced rows exist, but service-layer checks must also ensure linked rows belong to the same organization. Add PostgreSQL row-level security and cross-tenant integration tests before production.
- Monetary values use signed `BIGINT` minor units and a separate ISO-4217 currency code. Never use floating-point arithmetic for money. Serialize BigInt values as decimal strings in JSON.
- Business dates use PostgreSQL `DATE`; operational timestamps use `TIMESTAMPTZ(6)`.
- Statement imports are idempotent per organization using a file checksum. Statement rows are unique by import and line number.
- Match suggestions retain a confidence score and explanation; they require an authorized human confirmation.
- Audit events are append-only by application policy. Production hardening must deny UPDATE/DELETE to the application database role.

## Migration workflow

The initial PostgreSQL migration is committed at `apps/api/prisma/migrations/20261230180000_init/migration.sql`. It creates the initial enums, 13 domain tables, indexes, unique constraints, and foreign keys represented by the Prisma schema. CI applies this committed migration to a fresh ephemeral PostgreSQL 16 database using `prisma migrate deploy` before running integration tests.

For local development, configure `DATABASE_URL` in `.env` and run:

```bash
npm run db:generate --workspace @reconcileos/api
npm run db:migrate:deploy --workspace @reconcileos/api
```

For future schema changes, create a new reviewed migration with `npm run db:migrate:dev --workspace @reconcileos/api -- --name descriptive_change`, inspect and commit the generated SQL, and verify it through CI. Never edit an already-applied migration; create a forward migration instead. Never run migrations against production without a reviewed change, backup, and recovery plan.
## Database integration tests

The API test suite includes a PostgreSQL-backed integration test. It verifies that tenant-owned ledger rows are queried with an organization scope, BIGINT minor-unit values round-trip without precision loss, and duplicate organization/user memberships are rejected by the database unique constraint.

The test runs when `DATABASE_URL` is configured and is skipped when no database URL is available. CI provisions an ephemeral PostgreSQL service, applies the Prisma schema, and runs the test suite against that database:

```bash
npm run db:generate --workspace @reconcileos/api
npm run db:check --workspace @reconcileos/api
npm test --workspace @reconcileos/api
```

These tests demonstrate tenant-scoped query behavior in the tested service query, not PostgreSQL row-level security. Cross-tenant protections still need to be enforced centrally in application services and verified with broader authorization tests before production.
