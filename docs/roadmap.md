# ReconcileOS — Delivery Plan

## Milestone 1 — Foundation and architecture
- [x] Product scope and initial README
- [x] Repository conventions and Node.js baseline
- [x] Monorepo workspace skeleton
- [x] System architecture and architecture decisions
- [x] Domain model and relationship diagram
- [ ] Review and verify scaffold locally

## Milestone 2 — Backend and database
- [x] PostgreSQL schema, initial migration, and constraints (migration deploy verified in CI)
- [x] PostgreSQL RLS policies for organizations and tenant-owned domain tables
- [x] Transaction-local organization context helper
- [x] Cross-tenant read/write isolation integration tests using a restricted database role
- Authentication, organization membership verification, and RBAC
- Validated REST API and OpenAPI contract
- Statement import pipeline and idempotency
- Reconciliation matching and exception workflows

## Milestone 3 — Frontend and user experience
- Finance dashboard and organization workspace
- Statement import and preview
- Reconciliation run and match review
- Exception resolution and approval screens
- Accessible responsive design and clear empty/error states

## Milestone 4 — Security, testing, and operations
- [x] PostgreSQL tenant-isolation policy tests in CI
- Unit, integration, and end-to-end test suites
- Secure upload and file validation
- Structured logging and operational health checks
- Docker and CI pipeline
- [ ] Apply tenant context across every tenant-owned API/service query after authentication is implemented
- [ ] Verify production migration and application roles

## Milestone 5 — Release and portfolio readiness
- Production deployment and environment configuration
- Seeded synthetic demo organization and data
- Screenshots, API docs, and architecture documentation
- Performance and security review
- Release checklist and interview walkthrough

## Definition of done

A milestone is complete only when its deliverables exist in the repository and the relevant checks have been run successfully. Planned functionality must never be described as implemented. Real bank data must not be used in development demos.
