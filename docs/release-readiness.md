# ReconcileOS — Release Readiness

**Release posture: NO-GO for production.** The current repository is suitable for continued development and synthetic-data demonstrations only. This checklist intentionally distinguishes code that exists from controls that still need external configuration or operational evidence.

## Verified repository capabilities

- React + TypeScript workspace and Express + TypeScript API.
- PostgreSQL schema, committed migrations and tenant row-level security.
- Database-backed sessions, password hashing, membership checks and role-based access.
- Bounded CSV import with validation, content fingerprinting and atomic persistence.
- Automatic and manual reconciliation with explainable outcomes and audit records.
- Exception review, maker-checker restrictions, reporting endpoints and workspace UI.
- OpenAPI 3.1 JSON discovery, health endpoint, HTTP security headers and bounded JSON body parsing.
- GitHub Actions quality workflow provisions PostgreSQL, applies migrations, creates a restricted application role, then typechecks, builds and runs unit/integration tests.

## Production blockers

- [ ] Deploy API and web application to a selected production platform and verify the exact deployed commit.
- [ ] Provision managed PostgreSQL, TLS, backups, point-in-time recovery and a tested restore procedure.
- [ ] Configure distinct migration-owner and non-owner runtime database credentials; runtime role must not own tables or have BYPASSRLS.
- [ ] Configure production DATABASE_URL, WEB_ORIGIN, session-cookie settings and all platform-specific variables without committing secrets.
- [x] Replace the process-local authentication rate limiter with an atomic PostgreSQL-backed store shared across API instances. Verify the migration and runtime-role grants in CI before release.
- [ ] Complete the Prisma 8 route migration or explicitly freeze and document the supported mixed-runtime boundary.
- [ ] Add durable background processing for imports/reconciliation if workloads exceed synchronous limits.
- [ ] Add structured, redacted logs, error monitoring, metrics, alerting and operational runbooks.
- [ ] Add browser E2E coverage for registration, import, automatic match, manual match, exception review and tenant denial.
- [ ] Complete accessibility, dependency, application-security and performance reviews; attach their results.
- [ ] Implement and verify a repeatable synthetic demo seed. Never seed or upload real customer/bank records.
- [ ] Capture current UI screenshots and a walkthrough tied to the deployed commit.
- [ ] Verify retention, deletion, privacy, incident response and financial-data handling requirements for the intended jurisdiction and customer.

## Pre-release verification

Run from the repository root with Node.js 22.18+ and a disposable PostgreSQL database:

~~~sh
npm ci
npm run db:generate --workspace @reconcileos/api
npm run db:contract:emit --workspace @reconcileos/api
npm run db:migrate:deploy --workspace @reconcileos/api
npm run typecheck
npm run build
npm test
~~~

For CI sign-off, require the GitHub Actions CI workflow and Dependency Security Audit workflow to complete successfully for the exact release commit. Review failed job logs; do not infer a pass from a queued, skipped, cancelled or in-progress run.

## Go / no-go decision

A production release is **GO** only after every production blocker above is either completed with evidence or explicitly accepted by the accountable system owner as a documented risk. The current state is **NO-GO**: there is no verified production deployment, no production database/backup evidence, no shared rate-limit store, and no repeatable demo seed.

## Demo safety

Use synthetic names, organizations, account numbers, amounts and statement references only. Keep demo credentials out of source control. Do not connect real bank accounts or ingest real financial records into this development project.
