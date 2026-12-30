# ReconcileOS — Domain Model

## Core entities

| Entity | Purpose | Key invariants |
|---|---|---|
| Organization | Tenant boundary | Owns all business data |
| User | Authenticated identity | Unique normalized email |
| Membership | User's organization role | One membership per user and organization |
| LedgerAccount | Internal account | Belongs to one organization |
| LedgerTransaction | Internal financial entry | Amount in minor units; immutable source reference |
| BankAccount | External account mapping | Belongs to one organization |
| StatementImport | One uploaded statement intake | Idempotent per source fingerprint |
| StatementLine | Parsed bank row | Retains original row number and source values |
| ReconciliationRun | A matching execution | Records rule version and status |
| Match | Relationship between ledger and statement line | No duplicate allocation without explicit split workflow |
| Exception | Unresolved discrepancy | Requires reason and resolution history |
| Approval | Human authorization | Actor, decision, timestamp, and comment |
| AuditEvent | Security/business activity record | Append-only, tenant-scoped |

## Relationship overview

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : joins
  ORGANIZATION ||--o{ LEDGER_ACCOUNT : owns
  LEDGER_ACCOUNT ||--o{ LEDGER_TRANSACTION : records
  ORGANIZATION ||--o{ BANK_ACCOUNT : configures
  BANK_ACCOUNT ||--o{ STATEMENT_IMPORT : receives
  STATEMENT_IMPORT ||--o{ STATEMENT_LINE : contains
  ORGANIZATION ||--o{ RECONCILIATION_RUN : executes
  RECONCILIATION_RUN ||--o{ MATCH : produces
  LEDGER_TRANSACTION ||--o{ MATCH : participates
  STATEMENT_LINE ||--o{ MATCH : participates
  RECONCILIATION_RUN ||--o{ EXCEPTION : raises
  EXCEPTION ||--o{ APPROVAL : requires
  ORGANIZATION ||--o{ AUDIT_EVENT : records
```

## Money and dates

- Persist amounts as BIGINT minor units (for example, cents/paise) and store a three-letter ISO 4217 currency code.
- A transaction's currency is explicit; cross-currency matching is out of scope for the first release.
- Persist instants as timezone-aware timestamps (TIMESTAMPTZ).
- Preserve the bank-provided transaction date separately from the import timestamp.

## Matching lifecycle

```text
PENDING -> MATCHED
        -> NEEDS_REVIEW -> MATCHED
                       -> EXCEPTION
        -> EXCEPTION
```

A match decision records the algorithm/rule version, candidate evidence, actor or worker identity, and timestamp. Human overrides require a reason and generate an audit event.

## Tenant and audit constraints

Every tenant-owned table must include organization_id. Database constraints and server-side authorization must both enforce relationships within the same organization. Audit records must not contain credentials, session tokens, or full sensitive bank data.
