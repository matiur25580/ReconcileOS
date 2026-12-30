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
- PostgreSQL and Prisma ORM.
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

## Security notes

Sessions store only hashes of random tokens. Cookies are HttpOnly and SameSite=Lax, with Secure enabled in production. Authentication endpoints are rate-limited; the current rate-limit store is process-local and must be replaced with a shared store for multi-instance production. Use a non-superuser application DB role without BYPASSRLS. Email verification, password reset, MFA, and production deployment are not implemented.

## Status

Early development. Authentication, membership verification, role middleware, PostgreSQL RLS, and CI integration tests are implemented. Statement import, reconciliation workflows, production hardening, and deployment are not complete. Do not process real financial data.
