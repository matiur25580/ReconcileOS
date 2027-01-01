# ReconcileOS — Delivery Plan

This roadmap records verified repository capabilities, not aspirations. A checkbox is marked only when the implementation exists and its relevant automated checks have passed.

## Milestone 1 — Foundation and architecture
- [x] Product scope and initial README
- [x] Repository conventions and Node.js baseline
- [x] Monorepo workspace skeleton
- [x] System architecture and architecture decisions
- [x] Scaffold, workspace typecheck and build are exercised by GitHub Actions
- [x] Containerized local development stack (Dockerfiles and Compose; CI image-build verification)

**Status:** Core foundation and reproducible containerized local development are implemented. Production container hardening remains separate.

## Milestone 2 — Backend and database
- [x] PostgreSQL schema, committed migrations, constraints and migration-history check
- [x] PostgreSQL RLS policies and transaction-local organization context
- [x] Registration, password hashing, database-backed sessions, login/logout/profile
- [x] Organization membership verification and role authorization middleware
- [x] Owner/admin member listing endpoint
- [x] Authentication, RBAC and tenant-isolation integration coverage
- [x] Validated REST endpoints and OpenAPI 3.1 discovery endpoint
- [x] Bounded CSV statement import, content idempotency and atomic persistence
- [x] Automatic matching, manual matching, exception review and audit trail
- [x] Reconciliation run, match, unmatched-ledger and dashboard reporting endpoints
- [ ] Email verification, password reset, MFA, invitations and account recovery
- [ ] Complete Prisma 8 route migration and remove legacy Prisma 7 runtime use
- [ ] Add asynchronous import/matching workers and durable retry handling

**Status:** Core backend workflows are implemented; identity lifecycle, worker processing and ORM migration are incomplete.

## Milestone 3 — Frontend and user experience
- [x] Finance dashboard and organization workspace
- [x] Sign-up, login and session-aware navigation
- [x] Ledger and bank account management
- [x] Statement CSV import and import history
- [x] Reconciliation run, match review and manual matching
- [x] Exception queue, exception detail and approval inbox
- [x] Reports and audit-history views
- [x] Responsive workspace layout and basic loading/error/empty states
- [ ] Accessibility audit and keyboard/screen-reader verification
- [ ] Cursor-based load-more across all large UI lists
- [ ] Browser E2E suite for critical finance workflows

**Status:** Main workspace workflows are implemented; accessibility and browser-level verification remain open.

## Milestone 4 — Security, testing and operations
- [x] PostgreSQL tenant-isolation policy tests in CI
- [x] Authentication/session/RBAC tests in CI
- [x] Unit and database-backed integration test suites
- [x] Authentication endpoint rate limiting and origin checks
- [x] HTTP security headers, bounded JSON request body and health endpoint
- [x] GitHub Actions workflow for schema validation, migrations, restricted DB role, typecheck, build and tests
- [x] Dependency audit workflow configuration
- [ ] Replace process-local rate limiter with a shared store for multi-instance production
- [ ] Apply and verify tenant context across every route during complete Prisma 8 migration
- [ ] Structured, redacted application logging and operational metrics
- [ ] Secure object-storage upload pipeline (current CSV endpoint accepts bounded text payloads only)
- [x] Dockerfiles and reproducible local Compose stack
- [x] CI validation of Compose configuration and API/web development image builds
- [ ] Production migration rehearsal and least-privilege runtime role verification outside CI
- [ ] Browser E2E and load/security test evidence

**Status:** Local container workflow is implemented; production operations and hardening are not complete.

## Milestone 5 — Release and portfolio readiness
- [x] Product scope, architecture and database design documentation
- [x] API endpoint discovery and local OpenAPI JSON documentation
- [x] Release-readiness checklist with explicit blockers and go/no-go criteria
- [ ] Production deployment and environment configuration
- [ ] Repeatable seeded synthetic demo organization and data
- [ ] Screenshots and verified public demo walkthrough
- [ ] Performance and security review with recorded evidence
- [ ] Release tag and final interview walkthrough

**Status:** Documentation baseline is ready; deployment, demo data, evidence and release sign-off are blocked.

## Definition of done

A milestone is complete only when every required deliverable in its scope exists in the repository and the relevant checks have run successfully. A workflow that is queued or in progress is not a pass. A local/preview deployment is not a production release. Planned functionality must never be described as implemented. Real bank data must never be used in development demos.

See [release readiness](release-readiness.md) for the current go/no-go criteria and external prerequisites.
