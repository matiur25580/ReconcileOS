import type { Prisma, PrismaClient } from "./generated/prisma/client.js";

/**
 * Run tenant-owned database work with a transaction-local PostgreSQL RLS context.
 *
 * The organization ID must come from a verified authenticated membership,
 * never directly from an untrusted request field. The context is local to this
 * transaction, so pooled connections cannot leak one request's tenant to another.
 */
export function withOrganizationContext<T>(
  prisma: PrismaClient,
  organizationId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!organizationId) {
    throw new Error("An authenticated organization context is required");
  }

  return prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT set_config('app.current_organization_id', ${organizationId}, true)`;
    return operation(transaction);
  });
}
