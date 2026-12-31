import { Router } from "express";
import { Prisma } from "./generated/prisma/client.js";
import { z } from "zod";
import { prisma } from "./db.js";
import { db as prisma8 } from "./prisma/db.js";
import { requireAuthentication, requireOrganizationMembership, requireRoles } from "./auth.js";
import { withOrganizationContext } from "./tenant-context.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const currency = z.string().regex(/^[A-Z]{3}$/);
const uuid = z.string().uuid();
const amount = z.string().regex(/^-?(0|[1-9]\d{0,18})$/).refine(v => /^-?(0|[1-9]\d{0,18})$/.test(v) && BigInt(v) !== 0n && BigInt(v) >= -9223372036854775808n && BigInt(v) <= 9223372036854775807n, "Nonzero signed BIGINT required");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(v);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10) === v;
}, "Invalid calendar date");
const accountInput = z.object({ code: text(40), name: text(160), currency }).strict();
const transactionInput = z.object({
  ledgerAccountId: uuid, externalReference: text(120).optional(), description: text(500),
  amountMinor: amount, currency, transactionDate: date, sourceKey: text(160).optional(),
}).strict();
const listInput = z.object({ cursor: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict();
const accountSelect = { id:true, code:true, name:true, currency:true, isActive:true, createdAt:true } as const;
const transactionSelect = { id:true, ledgerAccountId:true, externalReference:true, description:true, amountMinor:true, currency:true, transactionDate:true, status:true, sourceKey:true, createdAt:true } as const;
type Membership = { organizationId:string; userId:string };
const read = [requireAuthentication, requireOrganizationMembership];
const write = [...read, requireRoles("OWNER","ADMIN","FINANCE_MANAGER","ACCOUNTANT")];
export const ledgerRouter = Router();
function membership(response: {locals: Record<string,unknown>}) { return response.locals.membership as Membership; }
function conflict(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return true;
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}
function transactionView<T extends {amountMinor:bigint; transactionDate:Date|string}>(t:T) {
  const transactionDate = t.transactionDate instanceof Date
    ? t.transactionDate.toISOString().slice(0,10)
    : t.transactionDate;
  return {...t, amountMinor:t.amountMinor.toString(), transactionDate};
}

ledgerRouter.get("/:organizationId/ledger-accounts", ...read, async (req,res) => {
  const q = listInput.safeParse(req.query);
  if (!q.success) { res.status(400).json({error:"Invalid pagination"}); return; }
  const {organizationId} = membership(res);
  const {cursor,limit} = q.data;
  const rows = await prisma8.transaction(async tx => {
    await tx.query(
      prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
        .returnsRow({ set_config: "pg/text@1" })
        .build(),
    );
    const accounts = tx.orm.public.LedgerAccount
      .where({ organizationId })
      .select("id", "code", "name", "currency", "isActive", "createdAt")
      .orderBy(account => account.id.asc());
    return (cursor
      ? accounts.where(account => account.id.gt(cursor)).limit(limit + 1)
      : accounts.limit(limit + 1)
    ).all();
  });
  const hasMore = rows.length > limit; const accounts = rows.slice(0,limit);
  res.json({accounts,nextCursor:hasMore ? accounts.at(-1)?.id : null});
});
ledgerRouter.post("/:organizationId/ledger-accounts", ...write, async (req,res) => {
  const input = accountInput.safeParse(req.body);
  if (!input.success) { res.status(400).json({error:"Invalid ledger account",issues:input.error.issues}); return; }
  const {organizationId,userId} = membership(res);
  try {
    const account = await prisma8.transaction(async tx => {
      await tx.query(
        prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
          .returnsRow({ set_config: "pg/text@1" })
          .build(),
      );
      const created = await tx.orm.public.LedgerAccount
        .select("id", "code", "name", "currency", "isActive", "createdAt")
        .create({organizationId,...input.data});
      await tx.orm.public.AuditEvent.create({
        organizationId,
        actorId: userId,
        action: "ledger_account.created",
        entityType: "LedgerAccount",
        entityId: created.id,
        metadata: {code:created.code,currency:created.currency},
      });
      return created;
    });
    res.status(201).json({account});
  } catch(error) {
    if (error instanceof Error && "sqlState" in error && error.sqlState === "23505") {
      res.status(409).json({error:"Ledger account code already exists"});
      return;
    }
    throw error;
  }
});
ledgerRouter.get("/:organizationId/ledger-transactions", ...read, async (req,res) => {
  const q = listInput.extend({accountId:uuid.optional()}).safeParse(req.query);
  if (!q.success) { res.status(400).json({error:"Invalid pagination or account filter"}); return; }
  const {organizationId} = membership(res);
  const {cursor,limit,accountId} = q.data;
  const rows = await prisma8.transaction(async tx => {
    await tx.query(
      prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
        .returnsRow({ set_config: "pg/text@1" })
        .build(),
    );
    const transactions = tx.orm.public.LedgerTransaction
      .where({ organizationId, ...(accountId ? { ledgerAccountId: accountId } : {}) })
      .select(
        "id",
        "ledgerAccountId",
        "externalReference",
        "description",
        "amountMinor",
        "currency",
        "transactionDate",
        "status",
        "sourceKey",
        "createdAt",
      )
      .orderBy(transaction => transaction.id.asc());
    return (cursor
      ? transactions.where(transaction => transaction.id.gt(cursor)).limit(limit + 1)
      : transactions.limit(limit + 1)
    ).all();
  });
  const hasMore = rows.length > limit; const transactions = rows.slice(0,limit);
  res.json({transactions:transactions.map(transactionView),nextCursor:hasMore ? transactions.at(-1)?.id : null});
});
ledgerRouter.post("/:organizationId/ledger-transactions", ...write, async (req,res) => {
  const input = transactionInput.safeParse(req.body);
  if (!input.success) { res.status(400).json({error:"Invalid ledger transaction",issues:input.error.issues}); return; }
  const {organizationId,userId} = membership(res);
  try {
    const result = await prisma8.transaction(async tx => {
      await tx.query(
        prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
          .returnsRow({ set_config: "pg/text@1" }).build(),
      );
      const account = await tx.orm.public.LedgerAccount.where({id:input.data.ledgerAccountId,organizationId}).select("currency","isActive").first();
      if (!account) return {error:"Ledger account not found",status:404 as const};
      if (!account.isActive || account.currency !== input.data.currency) return {error:"Account is inactive or currency does not match",status:422 as const};
      const {amountMinor,transactionDate,externalReference,sourceKey,...rest} = input.data;
      const transaction = await tx.orm.public.LedgerTransaction.select("id","ledgerAccountId","externalReference","description","amountMinor","currency","transactionDate","status","sourceKey","createdAt").create({...rest,organizationId,amountMinor:BigInt(amountMinor),transactionDate,...(externalReference !== undefined ? {externalReference}:{}),...(sourceKey !== undefined ? {sourceKey}:{})});
      await tx.orm.public.AuditEvent.create({organizationId,actorId:userId,action:"ledger_transaction.created",entityType:"LedgerTransaction",entityId:transaction.id,metadata:{ledgerAccountId:transaction.ledgerAccountId,amountMinor,currency:transaction.currency}});
      return {transaction};
    });
    if ("error" in result && result.error !== undefined) { res.status(result.status!).json({error:result.error}); return; }
    res.status(201).json({transaction:transactionView(result.transaction)});
  } catch(error) { if(error instanceof Error && "sqlState" in error && error.sqlState === "23505"){res.status(409).json({error:"Transaction source key already exists"});return;} throw error; }
});
