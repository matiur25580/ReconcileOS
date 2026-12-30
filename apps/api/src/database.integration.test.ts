import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const databaseUrl = process.env.DATABASE_URL;
const prisma = new PrismaClient();
const runId = `integration-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!databaseUrl)("PostgreSQL persistence integration", () => {
  const organizationIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (organizationIds.length) {
      await prisma.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it("persists tenant-scoped ledger data and exact integer money values", async () => {
    const [firstOrganization, secondOrganization] = await Promise.all([
      prisma.organization.create({
        data: { name: "Integration Tenant One", slug: `${runId}-one` },
      }),
      prisma.organization.create({
        data: { name: "Integration Tenant Two", slug: `${runId}-two` },
      }),
    ]);
    organizationIds.push(firstOrganization.id, secondOrganization.id);

    const user = await prisma.user.create({
      data: {
        email: `${runId}@example.test`,
        displayName: "Integration Accountant",
      },
    });
    userIds.push(user.id);

    await prisma.membership.create({
      data: {
        organizationId: firstOrganization.id,
        userId: user.id,
        role: "ACCOUNTANT",
      },
    });

    const account = await prisma.ledgerAccount.create({
      data: {
        organizationId: firstOrganization.id,
        code: "CASH-001",
        name: "Operating Cash",
        currency: "USD",
      },
    });

    const exactAmount = 9007199254740993n;
    const transaction = await prisma.ledgerTransaction.create({
      data: {
        organizationId: firstOrganization.id,
        ledgerAccountId: account.id,
        description: "Precision integration fixture",
        amountMinor: exactAmount,
        currency: "USD",
        transactionDate: new Date("2026-12-01T00:00:00.000Z"),
        sourceKey: `${runId}-source`,
      },
    });

    const persisted = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: transaction.id },
    });
    expect(persisted.amountMinor).toBe(exactAmount);

    const tenantOneRows = await prisma.ledgerTransaction.findMany({
      where: { organizationId: firstOrganization.id },
    });
    const tenantTwoRows = await prisma.ledgerTransaction.findMany({
      where: { organizationId: secondOrganization.id },
    });

    expect(tenantOneRows.map((row) => row.id)).toContain(transaction.id);
    expect(tenantTwoRows).toHaveLength(0);

    await expect(
      prisma.membership.create({
        data: {
          organizationId: firstOrganization.id,
          userId: user.id,
          role: "AUDITOR",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
