# ReconcileOS — Delivery Plan

## Milestone 1 — Foundation and architecture
- [x] Product scope and initial README
- [x] Repository conventions and Node.js baseline
- [x] Monorepo workspace skeleton
- [x] System architecture and architecture decisions
- [ ] Review and verify scaffold locally

## Milestone 2 — Backend and database
- [x] PostgreSQL schema, migrations, and constraints (verified in CI)
- [x] PostgreSQL RLS policies and transaction-local organization context
- [x] Registration, password hashing, and database-backed sessions
- [x] Login, logout, authenticated profile endpoint
- [x] Organization membership verification and role authorization middleware
- [x] Owner/admin member listing endpoint
- [x] Authentication and RBAC integration tests in CI
- Email verification, password reset, MFA, invitations, and account recovery
- Validated REST API and OpenAPI contract
- Statement import pipeline and idempotency
- Reconciliation matching and exception workflows

## Milestone 3 — Frontend and user experience
- Finance dashboard and organization workspace
- Sign-up, login, and session-aware navigation
- Statement import and preview
- Reconciliation run and match review
- Exception resolution and approval screens
- Accessible responsive design and clear empty/error states

## Milestone 4 — Security, testing, and operations
- [x] PostgreSQL tenant-isolation policy tests in CI
- [x] Authentication/session/RBAC tests in CI
- [x] Authentication endpoint rate limiting and origin checks
- Unit, integration, and end-to-end test suites
- Secure upload and file validation
- Structured logging and operational health checks
- Docker and CI pipeline
- [ ] Replace process-local rate limiter with a shared store for multi-instance production
- [ ] Apply tenant context across all future tenant-owned service queries
- [ ] Verify production migration and application roles

## Milestone 5 — Release and portfolio readiness
- Production deployment and environment configuration
- Seeded synthetic demo organization and data
- Screenshots, API docs, and architecture documentation
- Performance and security review
- Release checklist and interview walkthrough

## Definition of done

A milestone is complete only when its deliverables exist in the repository and the relevant checks have been run successfully. Planned functionality must never be described as implemented. Real bank data must not be used in development demos.
