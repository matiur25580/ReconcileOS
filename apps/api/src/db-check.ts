import { prisma } from "./db.js";

try {
  await prisma.$queryRaw`SELECT 1`;
  process.stdout.write("Database connection successful\n");
} finally {
  await prisma.$disconnect();
}
