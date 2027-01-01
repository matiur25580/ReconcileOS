# ReconcileOS — Architecture

## Product boundary

ReconcileOS is a multi-tenant financial operations application. It imports external bank statement rows, compares them with organization-owned ledger transactions, tracks unresolved exceptions, and records approvals and audit events.

The initial release is a modular monolith. This keeps deployment and local development straightforward while preserving explicit domain boundaries that can be extracted later if scale requires it.

## System context

```mermaid
flowchart TD
  U[Finance users and auditors] --> WEB[React web application]
  WEB --> API[Express API]
  API --> ID[Identity and access]
  ID --> DB[(PostgreSQL)]
  API --> JOB[Background job processor]
  JOB --> DB
  BANK[Bank CSV exports] --> IMPORT[Statement import workflow]
  IMPORT --> DB
  API --> AUDIT[Append-only audit events]
  AUDIT --> DB
```

## Runtime components

- **Web:** React + TypeScript single-page application. The browser never connects directly to PostgreSQL.
- **API:** Node.js + Express + TypeScript. Owns registration, login, opaque database-backed sessions, authentication, organization membership verification, role authorization, validation, domain operations, and API contracts.
- **Database:** PostgreSQL is the source of truth for tenant data and transactional workflows. RLS is enabled for organizations and tenant-owned business tables.
- **Worker:** Processes statement imports and reconciliation runs asynchronously. The first implementation may run as a separate process in the same codebase.
- **Object storage:** A later deployment concern for uploaded source files; never store raw bank files in public web paths.

## Identity and request authorization

- Registration creates a user, an organization, an OWNER membership, and a hashed opaque session token atomically.
- Passwords are hashed with Node.js scrypt; raw passwords and session tokens are never persisted.
- Session cookies are HttpOnly, SameSite=Lax, and Secure in production. Sessions expire after seven days and can be revoked at logout.
- Authentication resolves the opaque cookie to a database session. Organization access is then checked against a membership row inside transaction-local RLS context. A client-supplied organization ID is only a selector, never proof of membership.
- RBAC is deny-by-default. OWNER and ADMIN can list members; finance and audit permissions are mapped by role in the API.
- Authentication endpoints use an atomic PostgreSQL-backed rate-limit store shared across API instances.
- HTTP requests emit structured JSON logs with a generated request ID, method, path, status and duration. Query strings, headers, cookies, request bodies, IP addresses and error messages are deliberately excluded; unhandled errors record only the error class and request ID.
- Mutating browser requests with an Origin header must match WEB_ORIGIN. SameSite cookies provide an additional CSRF defense.

## Architectural decisions

1. **Modular monolith first:** domain modules have explicit ownership and interfaces; no premature microservices.
2. **Tenant isolation:** every tenant-owned record carries an organization identifier. Authorization checks tenant membership and role on the server, then sets transaction-local PostgreSQL RLS context.
3. **Money representation:** store monetary values as integer minor units plus ISO currency code. Never use JavaScript floating-point arithmetic for money.
4. **Traceability:** imported source rows and audit events remain traceable to their origin. Corrections are recorded as new events rather than silently overwriting history.
5. **Idempotent imports:** each import has a stable idempotency key and source fingerprint to prevent accidental duplicate processing.
6. **Explicit matching:** matching rules are versioned and produce explainable match decisions. Ambiguous candidates go to human review.
7. **Secure defaults:** deny access by default, validate at API boundaries, use secure cookies in production, and avoid logging sensitive financial data.

## Initial domain modules

- Identity and access
- Organizations and memberships
- Ledger accounts and transactions
- Bank accounts and statements
- Statement imports
- Reconciliation runs and match decisions
- Exceptions and approvals
- Audit events

## Deployment shape

A web process, API process, worker process, and managed PostgreSQL database. Production secrets are injected by the deployment platform; they are never committed to the repository. Production must use a non-superuser application database role without BYPASSRLS, separate from the migration owner.

## Quality attributes

- Correctness and explainability of financial matching
- Tenant isolation and least-privilege access
- Reliable retry-safe imports
- Complete auditability of sensitive operations
- Observable background processing
- Maintainable modular boundaries
