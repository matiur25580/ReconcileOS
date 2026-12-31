-- Enforce one-to-one confirmed matches at the database boundary as well as
-- in the organization-serialized application workflow.
CREATE UNIQUE INDEX reconciliation_matches_confirmed_statement_unique
  ON reconciliation_matches (organization_id, statement_line_id)
  WHERE status = 'CONFIRMED';

CREATE UNIQUE INDEX reconciliation_matches_confirmed_ledger_unique
  ON reconciliation_matches (organization_id, ledger_transaction_id)
  WHERE status = 'CONFIRMED';
