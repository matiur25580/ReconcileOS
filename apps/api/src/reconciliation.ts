import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { requireAuthentication, requireOrganizationMembership, requireRoles } from "./auth.js";
import { withOrganizationContext } from "./tenant-context.js";
import { matchTransactions } from "./matching.js";
export const reconciliationRouter=Router();
reconciliationRouter.post("/:organizationId/reconciliation-runs",requireAuthentication,requireOrganizationMembership,requireRoles("OWNER","ADMIN","FINANCE_MANAGER","ACCOUNTANT"),async(req,res)=>{
 const input=z.object({importId:z.string().uuid(),ledgerAccountId:z.string().uuid()}).strict().safeParse(req.body);
 if(!input.success){res.status(400).json({error:"Invalid reconciliation scope"});return;}
 const {organizationId,userId}=res.locals.membership as {organizationId:string;userId:string};
 const {importId,ledgerAccountId}=input.data;
 const result=await withOrganizationContext(prisma,organizationId,async tx=>{
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))`;
  const statement=await tx.statementImport.findFirst({where:{id:importId,organizationId,status:"COMPLETED"},select:{id:true,bankAccount:{select:{currency:true}}}});
  const account=await tx.ledgerAccount.findFirst({where:{id:ledgerAccountId,organizationId,isActive:true},select:{id:true,currency:true}});
  if(!statement||!account||statement.bankAccount.currency!==account.currency)return {status:422 as const,error:"Completed import and active same-currency ledger account required"};
  const prior=await tx.reconciliationRun.findFirst({where:{organizationId,summary:{path:["importId"],equals:importId}}});
  if(prior)return {status:409 as const,error:"Import already reconciled",runId:prior.id};
  const lines=await tx.statementLine.findMany({where:{organizationId,importId},orderBy:{id:"asc"},take:501});
  const ledger=await tx.ledgerTransaction.findMany({where:{organizationId,ledgerAccountId,status:"PENDING",currency:account.currency},orderBy:{id:"asc"},take:501});
  if(lines.length>500||ledger.length>500)return {status:422 as const,error:"Scope exceeds synchronous matching limit of 500 records"};
  const decisions=matchTransactions(ledger,lines);
  const run=await tx.reconciliationRun.create({data:{organizationId,createdById:userId,status:"RUNNING",startedAt:new Date(),ruleVersion:1}});
  for(const m of decisions.matched){
   await tx.reconciliationMatch.create({data:{organizationId,runId:run.id,ledgerTransactionId:m.ledgerId,statementLineId:m.statementId,status:"CONFIRMED",confidence:m.confidence,explanation:{rule:m.rule,version:1}}});
  }
  if(decisions.matched.length)await tx.ledgerTransaction.updateMany({where:{organizationId,id:{in:decisions.matched.map(m=>m.ledgerId)},status:"PENDING"},data:{status:"MATCHED"}});
  for(const item of decisions.review){
   await tx.reconciliationException.create({data:{organizationId,createdById:userId,statementLineId:item.statementId,reasonCode:"AMBIGUOUS_MATCH",description:"Multiple ledger candidates require manual review"}});
  }
  for(const id of decisions.unmatched){
   await tx.reconciliationException.create({data:{organizationId,createdById:userId,statementLineId:id,reasonCode:"UNMATCHED_STATEMENT",description:"No eligible ledger transaction found"}});
  }
  const summary={importId,ledgerAccountId,matched:decisions.matched.length,review:decisions.review.length,unmatchedStatements:decisions.unmatched.length};
  await tx.reconciliationRun.update({where:{id:run.id},data:{status:"COMPLETED",completedAt:new Date(),summary}});
  await tx.auditEvent.create({data:{organizationId,actorId:userId,action:"reconciliation.completed",entityType:"ReconciliationRun",entityId:run.id,metadata:summary}});
  return {status:201 as const,runId:run.id,summary};
 });
 res.status(result.status).json(result);
});
