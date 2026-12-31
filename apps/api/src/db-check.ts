import { db } from "./prisma/db.js";

const query = db.raw.sql`SELECT 1 AS "value"`
  .returnsRow({ value: "pg/int4@1" })
  .build();

try {
  const [row] = await db.query(query);
  if (row?.value !== 1) {
    throw new Error("Database health query returned an unexpected result");
  }
  process.stdout.write("Prisma 8 database connection successful\n");
} finally {
  await db.close();
}
