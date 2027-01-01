import { Router } from "express";
import { z } from "zod";
import { db as prisma8 } from "./prisma/db.js";
import { requireAuthentication, requireOrganizationMembership, requireRoles } from "./auth.js";
import { matchTransactions } from "./matching.js";
export const reconciliationRouter=Router();
reconciliationRouter.post("/:organizationId/reconciliation-runs",requireAuthentication,requireOrganizationMembership,requireRoles("OWNER","ADMIN","FINANCE_MANAGER","ACCOUNTANT"),async(req,res)=>{
 const input=z.object({importId:z.string().uuid(),ledgerAccountId:z.string().uuid()}).strict().safeParse(req.body);
 if(!input.success){res.status(400).json({error:"Invalid reconciliation scope"});return;}
 const {organizationId,userId}=res.locals.membership as {organizationId:string;userId:string};
 const {importId,ledgerAccountId}=input.data;
 const result=await prisma8.transaction(async tx=>{
  await tx.query(prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`.returnsRow({set_config:"pg/text@1"}).build());
  await tx.query(prisma8.raw.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))::text AS locked`.returnsRow({locked:"pg/text@1"}).build());
  const statement=await tx.orm.public.StatementImport
   .where({id:importId,organizationId,status:"COMPLETED"})
   .select("id","bankAccountId")
   .first();
  const account=await tx.orm.public.LedgerAccount
   .where({id:ledgerAccountId,organizationId,isActive:true})
   .select("id","currency")
   .first();
  if(!statement||!account)return {status:422 as const,error:"Completed import and active same-currency ledger account required"};
  const bank=await tx.orm.public.BankAccount
   .where({id:statement.bankAccountId,organizationId})
   .select("currency")
   .first();
  if(!bank||bank.currency!==account.currency)return {status:422 as const,error:"Completed import and active same-currency ledger account required"};
  const prior=await tx.query(prisma8.raw.sql`SELECT id::text AS id FROM reconciliation_runs
   WHERE organization_id=${organizationId} AND summary->>'importId'=${importId}
   LIMIT 1`.returnsRow({id:"pg/text@1"}).build());
  if(prior.length>0)return {status:409 as const,error:"Import already reconciled",runId:prior[0]!.id};
  const lines=await tx.orm.public.StatementLine
   .where({organizationId,importId})
   .select("id","amountMinor","currency","transactionDate","externalReference")
   .orderBy(line=>line.id.asc())
   .limit(501)
   .all();
  if(lines.length>500)return {status:422 as const,error:"Scope exceeds synchronous matching limit of 500 records"};
  const already=await tx.query(prisma8.raw.sql`SELECT m.id::text AS id FROM reconciliation_matches m
   INNER JOIN statement_lines s ON s.id=m.statement_line_id AND s.organization_id=m.organization_id
   WHERE m.organization_id=${organizationId} AND m.status='CONFIRMED'::"MatchStatus"
     AND s.import_id=${importId}
   LIMIT 1`.returnsRow({id:"pg/text@1"}).build());
  if(already.length>0)return {status:409 as const,error:"Import contains previously matched lines; automatic replay is not allowed"};
  const ledger=await tx.orm.public.LedgerTransaction
   .where({organizationId,ledgerAccountId,status:"PENDING",currency:account.currency})
   .select("id","amountMinor","currency","transactionDate","externalReference")
   .orderBy(transaction=>transaction.id.asc())
   .limit(501)
   .all();
  if(ledger.length>500)return {status:422 as const,error:"Scope exceeds synchronous matching limit of 500 records"};
  const decisions=matchTransactions(ledger.map(item=>({...item,transactionDate:new Date(`${item.transactionDate}T00:00:00.000Z`)})),lines.map(item=>({...item,transactionDate:new Date(`${item.transactionDate}T00:00:00.000Z`)})));
  const now=new Date();
  const run=await tx.orm.public.ReconciliationRun
   .select("id")
   .create({organizationId,createdById:userId,status:"RUNNING",startedAt:now,ruleVersion:1});
  for(const match of decisions.matched){
   await tx.orm.public.ReconciliationMatch.create({organizationId,runId:run.id,ledgerTransactionId:match.ledgerId,statementLineId:match.statementId,status:"CONFIRMED",explanation:{rule:match.rule,version:1,confidence:match.confidence}});
   const updated=await tx.query(prisma8.raw.sql`UPDATE ledger_transactions
    SET status='MATCHED'::"TransactionStatus"
    WHERE id=${match.ledgerId} AND organization_id=${organizationId}
      AND status='PENDING'::"TransactionStatus"
    RETURNING id::text AS id`.returnsRow({id:"pg/text@1"}).build());
   if(updated.length===0)throw new Error("Ledger transaction changed during automatic reconciliation");
  }
  for(const item of decisions.review){
   await tx.orm.public.ReconciliationException.create({organizationId,createdById:userId,statementLineId:item.statementId,reasonCode:"AMBIGUOUS_MATCH",description:"Multiple ledger candidates require manual review"});
  }
  for(const id of decisions.unmatched){
   await tx.orm.public.ReconciliationException.create({organizationId,createdById:userId,statementLineId:id,reasonCode:"UNMATCHED_STATEMENT",description:"No eligible ledger transaction found"});
  }
  const summary={importId,ledgerAccountId,matched:decisions.matched.length,review:decisions.review.length,unmatchedStatements:decisions.unmatched.length};
  const finalized=await tx.query(prisma8.raw.sql`UPDATE reconciliation_runs
   SET status='COMPLETED'::"RunStatus",completed_at=${new Date().toISOString()}::timestamptz,summary=${JSON.stringify(summary)}::jsonb
   WHERE id=${run.id} AND organization_id=${organizationId} AND status='RUNNING'::"RunStatus"
   RETURNING id::text AS id`.returnsRow({id:"pg/text@1"}).build());
  if(finalized.length===0)throw new Error("Reconciliation run could not be finalized");
  await tx.orm.public.AuditEvent.create({organizationId,actorId:userId,action:"reconciliation.completed",entityType:"ReconciliationRun",entityId:run.id,metadata:summary});
  return {status:201 as const,runId:run.id,summary};
 });
 res.status(result.status).json(result);
});

reconciliationRouter.post("/:organizationId/reconciliation-matches/manual",requireAuthentication,requireOrganizationMembership,requireRoles("OWNER","ADMIN","FINANCE_MANAGER","ACCOUNTANT"),async(req,res)=>{
 const input=z.object({statementLineId:z.string().uuid(),ledgerTransactionId:z.string().uuid(),reason:z.string().trim().min(10).max(500)}).strict().safeParse(req.body);
 if(!input.success){res.status(400).json({error:"Invalid manual match"});return;}
 const {organizationId,userId}=res.locals.membership as {organizationId:string;userId:string};
 const {statementLineId,ledgerTransactionId,reason}=input.data;
 const result=await prisma8.transaction(async tx=>{
  await tx.query(prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`.returnsRow({set_config:"pg/text@1"}).build());
  await tx.query(prisma8.raw.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))::text AS locked`.returnsRow({locked:"pg/text@1"}).build());
  const line=await tx.orm.public.StatementLine
   .where({id:statementLineId,organizationId})
   .select("id","importId","currency")
   .first();
  const ledger=await tx.orm.public.LedgerTransaction
   .where({id:ledgerTransactionId,organizationId})
   .select("id","currency","status")
   .first();
  if(!line||!ledger||line.currency!==ledger.currency)return {status:422 as const,error:"Eligible same-currency records required"};
  const statement=await tx.orm.public.StatementImport
   .where({id:line.importId,organizationId})
   .select("status")
   .first();
  if(!statement||statement.status!=="COMPLETED")return {status:422 as const,error:"Statement import must be completed before manual matching"};
  if(ledger.status!=="PENDING")return {status:409 as const,error:"Ledger transaction is no longer pending"};
  const existingLine=await tx.orm.public.ReconciliationMatch
   .where({organizationId,status:"CONFIRMED",statementLineId})
   .select("id")
   .first();
  const existingLedger=await tx.orm.public.ReconciliationMatch
   .where({organizationId,status:"CONFIRMED",ledgerTransactionId})
   .select("id")
   .first();
  if(existingLine||existingLedger)return {status:409 as const,error:"One of the records is already matched"};
  const now=new Date();
  const run=await tx.orm.public.ReconciliationRun
   .select("id")
   .create({organizationId,createdById:userId,status:"COMPLETED",startedAt:now,completedAt:now,summary:{manual:true}});
  const match=await tx.orm.public.ReconciliationMatch
   .select("id")
   .create({organizationId,runId:run.id,ledgerTransactionId,statementLineId,status:"CONFIRMED",reviewedById:userId,reviewedAt:now,explanation:{rule:"MANUAL",reason}});
  const updated=await tx.query(prisma8.raw.sql`UPDATE ledger_transactions
   SET status='MATCHED'::"TransactionStatus"
   WHERE id=${ledgerTransactionId} AND organization_id=${organizationId}
     AND status='PENDING'::"TransactionStatus"
   RETURNING id::text AS id`.returnsRow({id:"pg/text@1"}).build());
  if(updated.length===0)throw new Error("Ledger transaction changed during manual matching");
  await tx.query(prisma8.raw.sql`UPDATE reconciliation_exceptions
   SET status='RESOLVED'::"ExceptionStatus",resolution_note=${reason},resolved_at=${now.toISOString()}::timestamptz
   WHERE organization_id=${organizationId} AND statement_line_id=${statementLineId}
     AND status IN ('OPEN'::"ExceptionStatus",'IN_REVIEW'::"ExceptionStatus")
   RETURNING id::text AS id`.returnsRow({id:"pg/text@1"}).build());
  await tx.orm.public.AuditEvent.create({organizationId,actorId:userId,action:"reconciliation.manual_match",entityType:"ReconciliationMatch",entityId:match.id,metadata:{statementLineId,ledgerTransactionId,reason}});
  return {status:201 as const,matchId:match.id};
 });
 res.status(result.status).json(result);
});