import { describe, expect, it } from "vitest";
import { rolePermissions } from "./auth.js";

describe("organization role permissions", () => {
  it("gives owners the full organization permission set", () => {
    expect(rolePermissions.OWNER).toContain("organization:manage");
    expect(rolePermissions.OWNER).toContain("members:manage");
    expect(rolePermissions.OWNER).toContain("reconciliation:approve");
  });

  it("does not grant member administration to finance managers or accountants", () => {
    expect(rolePermissions.FINANCE_MANAGER).not.toContain("members:manage");
    expect(rolePermissions.ACCOUNTANT).not.toContain("members:manage");
  });

  it("keeps auditors read-only", () => {
    expect(rolePermissions.AUDITOR).toContain("finance:read");
    expect(rolePermissions.AUDITOR).toContain("audit:read");
    expect(rolePermissions.AUDITOR).not.toContain("finance:write");
    expect(rolePermissions.AUDITOR).not.toContain("reconciliation:approve");
  });
});
