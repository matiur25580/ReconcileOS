import {Router} from "express";
import {z} from "zod";
import {prisma} from "./db.js";
import {db as prisma8} from "./prisma/db.js";
import {withOrganizationContext} from "./tenant-context.js";
import {requireAuthentication,requireOrganizationMembership,requireRoles} from "./auth.js";
export const exceptionRouter=Router();
const read=[requireAuthentication,requireOrganizationMembership];
const decide=[...read,requireRoles("OWNER","ADMIN","FINANCE_MANAGER")];
const id=z.string().uuid();
const context=(res:{locals:Record<string,unknown>})=>res.locals.membership as {organizationId:string;userId:string};
exceptionRouter.get("/:organizationId/reconciliation-exceptions",...read,async(req,res)=>{
 const q=z.object({status:z.enum(["OPEN","IN_REVIEW","RESOLVED","WAIVED"]).optional(),cursor:id.optional(),limit:z.coerce.number().int().min(1).max(100).default(25)}).strict().safeParse(req.query);
 if(!q.success){res.status(400).json({error:"Invalid filter"});return;}
 const {organizationId}=context(res);
 const rows=await prisma8.transaction(async tx=>{
  await tx.query(prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`.returnsRow({set_config:"pg/text@1"}).build());
  const exceptions=tx.orm.public.ReconciliationException
   .where({organizationId,...(q.data.status?{status:q.data.status}:{})})
   .select("id","status","reasonCode","description","createdAt")
   .orderBy(exception=>exception.id.asc());
  return (q.data.cursor?exceptions.where(exception=>exception.id.gt(q.data.cursor!)).limit(q.data.limit+1):exceptions.limit(q.data.limit+1)).all();
 });
 const page=rows.slice(0,q.data.limit);res.json({exceptions:page,nextCursor:rows.length>q.data.limit?page.at(-1)?.id:null});
});
exceptionRouter.get("/:organizationId/reconciliation-exceptions/:exceptionId",...read,async(req,res)=>{
 const parsed=id.safeParse(req.params.exceptionId);if(!parsed.success){res.status(400).json({error:"Invalid exception ID"});return;}
 const {organizationId}=context(res);
 const item=await prisma8.transaction(async tx=>{
  await tx.query(prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`.returnsRow({set_config:"pg/text@1"}).build());
  return tx.orm.public.ReconciliationException
   .where({id:parsed.data,organizationId})
   .select("id","organizationId","ledgerTransactionId","statementLineId","createdById","status","reasonCode","description","resolutionNote","resolvedAt","createdAt")
   .first();
 });
 if(!item){res.status(404).json({error:"Exception not found"});return;}
 const related=await withOrganizationContext(prisma,organizationId,async tx=>{
  const approvals=await tx.approval.findMany({where:{organizationId,exceptionId:item.id},orderBy:{createdAt:"asc"},select:{id:true,actorId:true,status:true,comment:true,decidedAt:true}});
  const auditEvents=await tx.auditEvent.findMany({where:{organizationId,entityType:"ReconciliationException",entityId:item.id},orderBy:{occurredAt:"asc"},take:100,select:{id:true,actorId:true,action:true,metadata:true,occurredAt:true}});
  return {approvals,auditEvents};
 });
 const result={item:{...item,approvals:related.approvals},auditEvents:related.auditEvents};
 res.json({exception:result.item,auditEvents:result.auditEvents});
});
exceptionRouter.post("/:organizationId/reconciliation-exceptions/:exceptionId/decision",...decide,async(req,res)=>{
 const parsed=id.safeParse(req.params.exceptionId);
 const body=z.object({decision:z.enum(["APPROVE","REJECT"]),comment:z.string().trim().min(10).max(1000)}).strict().safeParse(req.body);
 if(!parsed.success||!body.success){res.status(400).json({error:"Invalid decision"});return;}
 const {organizationId,userId}=context(res);
 const result=await prisma8.transaction(async tx=>{
  await tx.query(prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`.returnsRow({set_config:"pg/text@1"}).build());
  await tx.query(prisma8.raw.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))::text AS locked`.returnsRow({locked:"pg/text@1"}).build());
  const item=await tx.orm.public.ReconciliationException
   .where({id:parsed.data,organizationId})
   .select("id","status","createdById")
   .first();
  if(!item)return {status:404 as const,error:"Exception not found"};
  if(item.status!=="OPEN"&&item.status!=="IN_REVIEW")return {status:409 as const,error:"Exception is already closed"};
  if(item.createdById===userId)return {status:403 as const,error:"A different user must review this exception"};
  const approve=body.data.decision==="APPROVE";
  const now=new Date();
  const approval=await tx.orm.public.Approval
   .select("id")
   .create({organizationId,exceptionId:item.id,actorId:userId,status:approve?"APPROVED":"REJECTED",comment:body.data.comment,decidedAt:now});
  const updated=await tx.query(prisma8.raw.sql`UPDATE reconciliation_exceptions
   SET status=${approve?"WAIVED":"IN_REVIEW"}::"ExceptionStatus",
       resolution_note=${body.data.comment},
       resolved_at=${approve?now:null}
   WHERE id=${item.id} AND organization_id=${organizationId}
     AND status IN ('OPEN'::"ExceptionStatus",'IN_REVIEW'::"ExceptionStatus")
   RETURNING id::text AS id`.returnsRow({id:"pg/text@1"}).build());
  if(!updated)throw new Error("Exception state changed during decision");
  await tx.orm.public.AuditEvent.create({organizationId,actorId:userId,action:approve?"reconciliation_exception.waived":"reconciliation_exception.rejected",entityType:"ReconciliationException",entityId:item.id,metadata:{approvalId:approval.id,comment:body.data.comment}});
  return {status:200 as const,approvalId:approval.id,exceptionStatus:approve?"WAIVED":"IN_REVIEW"};
 });
 res.status(result.status).json(result);
});
