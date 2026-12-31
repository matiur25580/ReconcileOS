import "dotenv/config";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "../../generated/prisma8/contract.d.js";
import contractJson from "../../generated/prisma8/contract.json" with { type: "json" };

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to connect to PostgreSQL");
}

export const contract = contractFromJson<Contract>(contractJson);
export const db = postgres({ url: connectionString, contract });
