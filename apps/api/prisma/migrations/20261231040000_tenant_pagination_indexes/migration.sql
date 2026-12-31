-- Support tenant-scoped keyset pagination for bank accounts and statement imports.
CREATE INDEX "bank_accounts_organization_id_id_idx"
  ON "bank_accounts"("organization_id", "id");

CREATE INDEX "statement_imports_organization_id_id_idx"
  ON "statement_imports"("organization_id", "id");
