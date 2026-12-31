import { randomUUID } from "node:crypto";
import { createPrismaClient } from "./db.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withOrganizationContext } from "./tenant-context.js";

const databaseUrl = process.env.DATABASE_URL;
const prisma = createPrismaClient();
const runId = `integration-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!databaseUrl)("PostgreSQL persistence and RLS integration", () => {
  const organizationIds: [string, string] = [randomUUID(), randomUUID()];
  const userIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const organizationId of organizationIds) {
      await withOrganizationContext(prisma, organizationId, async (transaction) => {
        await transaction.organization.deleteMany({ where: { id: organizationId } });
      });
    }
    if (userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it("denies access without tenant context and isolates reads and writes between organizations", async () => {
    const [firstOrganizationId, secondOrganizationId] = organizationIds;
    const user = await prisma.user.create({
      data: {
        email: `${runId}@example.test`,
        displayName: "Integration Accountant",
      },
    });
    userIds.push(user.id);

    const exactAmount = 9007199254740993n;
    const transactionIds: string[] = [];

    for (const [index, organizationId] of organizationIds.entries()) {
      await withOrganizationContext(prisma, organizationId, async (transaction) => {
        await transaction.organization.create({
          data: {
            id: organizationId,
            name: `Integration Tenant ${index + 1}`,
            slug: `${runId}-${index + 1}`,
          },
        });
        await transaction.membership.create({
          data: { organizationId, userId: user.id, role: "ACCOUNTANT" },
        });

        const account = await transaction.ledgerAccount.create({
          data: {
            organizationId,
            code: `CASH-00${index + 1}`,
            name: "Operating Cash",
            currency: "USD",
          },
        });

        const ledgerTransaction = await transaction.ledgerTransaction.create({
          data: {
            organizationId,
            ledgerAccountId: account.id,
            description: "Precision integration fixture",
            amountMinor: exactAmount,
            currency: "USD",
            transactionDate: new Date("2026-12-01T00:00:00.000Z"),
            sourceKey: `${runId}-source-${index + 1}`,
          },
        });
        transactionIds.push(ledgerTransaction.id);
      });
    }

    expect(await prisma.organization.findMany()).toHaveLength(0);
    expect(await prisma.membership.findMany()).toHaveLength(0);
    expect(await prisma.ledgerAccount.findMany()).toHaveLength(0);
    expect(await prisma.ledgerTransaction.findMany()).toHaveLength(0);

    const firstTenantRows = await withOrganizationContext(
      prisma,
      firstOrganizationId,
      async (transaction) => {
        const organizationRows = await transaction.organization.findMany();
        const ledgerRows = await transaction.ledgerTransaction.findMany();
        const persisted = await transaction.ledgerTransaction.findUniqueOrThrow({
          where: { id: transactionIds[0]! },
        });

        expect(persisted.amountMinor).toBe(exactAmount);
        expect(organizationRows.map((row) => row.id)).toEqual([firstOrganizationId]);
        return ledgerRows;
      },
    );
    expect(firstTenantRows.map((row) => row.id)).toEqual([transactionIds[0]!]);

    const secondTenantRows = await withOrganizationContext(
      prisma,
      secondOrganizationId,
      (transaction) => transaction.ledgerTransaction.findMany(),
    );
    expect(secondTenantRows.map((row) => row.id)).toEqual([transactionIds[1]!]);

    await expect(
      withOrganizationContext(prisma, firstOrganizationId, (transaction) =>
        transaction.ledgerAccount.create({
          data: {
            organizationId: secondOrganizationId,
            code: "CROSS-TENANT",
            name: "Must be rejected",
            currency: "USD",
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      withOrganizationContext(prisma, firstOrganizationId, (transaction) =>
        transaction.membership.create({
          data: {
            organizationId: firstOrganizationId,
            userId: user.id,
            role: "AUDITOR",
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
