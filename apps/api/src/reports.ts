import {Router} from "express";
import {z} from "zod";
import {prisma} from "./db.js";
import {withOrganizationContext} from "./tenant-context.js";
import {requireAuthentication,requireOrganizationMembership} from "./auth.js";
export const reportRouter=Router();
const read=[requireAuthentication,requireOrganizationMembership];
const uuid=z.string().uuid();
const context=(res:{locals:Record<string,unknown>})=>(res.locals.membership as {organizationId:string}).organizationId;
const page=z.object({cursor:uuid.optional(),limit:z.coerce.number().int().min(1).max(100).default(25)}).strict();
reportRouter.get("/:organizationId/reconciliation-runs",...read,async(req,res)=>{
 const q=page.safeParse(req.query);if(!q.success){res.status(400).json({error:"Invalid pagination"});return;}
 const organizationId=context(res);const {cursor,limit}=q.data;
 const rows=await withOrganizationContext(prisma,organizationId,tx=>tx.reconciliationRun.findMany({where:{organizationId,...(cursor?{id:{gt:cursor}}:{})},orderBy:{id:"asc"},take:limit+1,select:{id:true,status:true,ruleVersion:true,createdAt:true,completedAt:true,summary:true}}));
 const runs=rows.slice(0,limit);res.json({runs,nextCursor:rows.length>limit?runs.at(-1)?.id:null});
});
reportRouter.get("/:organizationId/reconciliation-runs/:runId",...read,async(req,res)=>{
 const id=uuid.safeParse(req.params.runId);if(!id.success){res.status(400).json({error:"Invalid run ID"});return;}
 const organizationId=context(res);
 const run=await withOrganizationContext(prisma,organizationId,tx=>tx.reconciliationRun.findFirst({where:{id:id.data,organizationId},select:{id:true,status:true,ruleVersion:true,createdAt:true,startedAt:true,completedAt:true,summary:true}}));
 if(!run){res.status(404).json({error:"Run not found"});return;}res.json({run});
});
reportRouter.get("/:organizationId/reconciliation-runs/:runId/matches",...read,async(req,res)=>{
 const id=uuid.safeParse(req.params.runId);const q=page.safeParse(req.query);if(!id.success||!q.success){res.status(400).json({error:"Invalid run ID or pagination"});return;}
 const organizationId=context(res);const {cursor,limit}=q.data;
 const result=await withOrganizationContext(prisma,organizationId,async tx=>{
  const run=await tx.reconciliationRun.findFirst({where:{id:id.data,organizationId},select:{id:true}});if(!run)return null;
  return tx.reconciliationMatch.findMany({where:{organizationId,runId:id.data,...(cursor?{id:{gt:cursor}}:{})},orderBy:{id:"asc"},take:limit+1,select:{id:true,ledgerTransactionId:true,statementLineId:true,status:true,confidence:true,explanation:true,reviewedById:true,reviewedAt:true}});
 });
 if(!result){res.status(404).json({error:"Run not found"});return;}
 const matches=result.slice(0,limit);res.json({matches,nextCursor:result.length>limit?matches.at(-1)?.id:null});
});
reportRouter.get("/:organizationId/reconciliation-unmatched-ledger",...read,async(req,res)=>{
 const q=page.extend({accountId:uuid.optional()}).safeParse(req.query);if(!q.success){res.status(400).json({error:"Invalid filter"});return;}
 const organizationId=context(res);const {cursor,limit,accountId}=q.data;
 const rows=await withOrganizationContext(prisma,organizationId,tx=>tx.ledgerTransaction.findMany({where:{organizationId,status:"PENDING",...(accountId?{ledgerAccountId:accountId}:{}),...(cursor?{id:{gt:cursor}}:{})},orderBy:{id:"asc"},take:limit+1,select:{id:true,ledgerAccountId:true,description:true,amountMinor:true,currency:true,transactionDate:true}}));
 const transactions=rows.slice(0,limit).map(t=>({...t,amountMinor:t.amountMinor.toString(),transactionDate:t.transactionDate.toISOString().slice(0,10)}));
 res.json({transactions,nextCursor:rows.length>limit?transactions.at(-1)?.id:null});
});
reportRouter.get("/:organizationId/reconciliation-dashboard",...read,async(_req,res)=>{
 const organizationId=context(res);
 const result=await withOrganizationContext(prisma,organizationId,async tx=>{
  const [runs,matches,exceptions,pending,totals]=await Promise.all([
   tx.reconciliationRun.groupBy({by:["status"],where:{organizationId},_count:{_all:true}}),
   tx.reconciliationMatch.groupBy({by:["status"],where:{organizationId},_count:{_all:true}}),
   tx.reconciliationException.groupBy({by:["status"],where:{organizationId},_count:{_all:true}}),
   tx.ledgerTransaction.count({where:{organizationId,status:"PENDING"}}),
   tx.ledgerTransaction.groupBy({by:["currency"],where:{organizationId,status:"PENDING"},_sum:{amountMinor:true},_count:{_all:true}}),
  ]);
  return {runs:Object.fromEntries(runs.map(r=>[r.status,r._count._all])),matches:Object.fromEntries(matches.map(r=>[r.status,r._count._all])),exceptions:Object.fromEntries(exceptions.map(r=>[r.status,r._count._all])),pendingLedgerCount:pending,pendingLedgerByCurrency:totals.map(t=>({currency:t.currency,count:t._count._all,netAmountMinor:t._sum.amountMinor?.toString()??"0"}))};
 });
 res.json(result);
});
