import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

try {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  process.stdout.write("Database connection successful.\n");
} catch (error) {
  process.stderr.write("Database connection failed. Check DATABASE_URL and PostgreSQL availability.\n");
  process.stderr.write(error instanceof Error ? `${error.name}: ${error.message}\n` : String(error));
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
