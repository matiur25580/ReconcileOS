import {createServer} from "node:http";
import { createPrismaClient } from "./db.js";
import {describe,it,expect} from "vitest";
import {createApp} from "./app.js";
import {withOrganizationContext} from "./tenant-context.js";
describe.skipIf(!process.env.DATABASE_URL)("exception approval API",()=>{
 it("enforces maker-checker, tenant scope, role and immutable closed decisions",async()=>{
  const db=createPrismaClient();const server=createServer(createApp());await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const address=server.address();if(!address||typeof address==="string")throw new Error("port");const base="http://127.0.0.1:"+address.port+"/api/v1";
  const register=async()=>{const r=await fetch(base+"/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:crypto.randomUUID()+"@example.test",displayName:"Exception Tester",password:"Correct-Horse-Battery-42!",organizationName:"Exception Test"})});expect(r.status).toBe(201);return {data:await r.json() as {organization:{id:string};user:{id:string}},cookie:r.headers.get("set-cookie")!.split(";")[0]!};};
  const users:Array<{data:{organization:{id:string};user:{id:string}};cookie:string}>=[];
  try{
   const maker=await register();users.push(maker);const reviewer=await register();users.push(reviewer);
   const org=maker.data.organization.id;
   await withOrganizationContext(db,org,tx=>tx.membership.create({data:{organizationId:org,userId:reviewer.data.user.id,role:"FINANCE_MANAGER"}}));
   const dashboard=await fetch(base+"/organizations/"+org+"/reconciliation-dashboard",{headers:{cookie:reviewer.cookie}});
   expect(dashboard.status).toBe(200);
   const stats=await dashboard.json() as {pendingLedgerCount:number};expect(stats.pendingLedgerCount).toBe(0);
   expect((await fetch(base+"/organizations/"+org+"/reconciliation-runs?limit=0",{headers:{cookie:reviewer.cookie}})).status).toBe(400);
   expect((await fetch(base+"/organizations/"+org+"/reconciliation-runs/"+crypto.randomUUID(),{headers:{cookie:reviewer.cookie}})).status).toBe(404);
   expect((await fetch(base+"/organizations/"+reviewer.data.organization.id+"/reconciliation-dashboard",{headers:{cookie:maker.cookie}})).status).toBe(403);
   const item=await withOrganizationContext(db,org,tx=>tx.reconciliationException.create({data:{organizationId:org,createdById:maker.data.user.id,reasonCode:"UNMATCHED_STATEMENT",description:"Missing transaction"}}));
   const exceptionList=await fetch(base+"/organizations/"+org+"/reconciliation-exceptions?limit=1",{headers:{cookie:reviewer.cookie}});
   expect(exceptionList.status).toBe(200);
   const exceptionPage=await exceptionList.json() as {exceptions:Array<{id:string}>;nextCursor:string|null};
   expect(exceptionPage.exceptions.map(x=>x.id)).toContain(item.id);
   expect(exceptionPage.exceptions).toHaveLength(1);
   const url=base+"/organizations/"+org+"/reconciliation-exceptions/"+item.id+"/decision";
   const call=(cookie:string,decision:string)=>fetch(url,{method:"POST",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({decision,comment:"Reviewed supporting evidence"})});
   expect((await call(maker.cookie,"APPROVE")).status).toBe(403);
   expect((await fetch(base+"/organizations/"+reviewer.data.organization.id+"/reconciliation-exceptions/"+item.id,{headers:{cookie:reviewer.cookie}})).status).toBe(404);
   expect((await call(reviewer.cookie,"REJECT")).status).toBe(200);
   expect((await call(reviewer.cookie,"APPROVE")).status).toBe(200);
   expect((await call(reviewer.cookie,"APPROVE")).status).toBe(409);
   const stored=await withOrganizationContext(db,org,tx=>tx.reconciliationException.findUnique({where:{id:item.id},include:{approvals:true}}));
   expect(stored?.status).toBe("WAIVED");expect(stored?.approvals).toHaveLength(2);
   const detail=await fetch(base+"/organizations/"+org+"/reconciliation-exceptions/"+item.id,{headers:{cookie:reviewer.cookie}});
   expect(detail.status).toBe(200);const detailBody=await detail.json() as {exception:{id:string;approvals:Array<{status:string;actorId:string}>};auditEvents:Array<{action:string}>};expect(detailBody.exception.id).toBe(item.id);expect(detailBody.exception.approvals).toHaveLength(2);expect(detailBody.exception.approvals.map(x=>x.status)).toEqual(["REJECTED","APPROVED"]);expect(detailBody.auditEvents.map(x=>x.action)).toEqual(["reconciliation_exception.rejected","reconciliation_exception.waived"]);
  }finally{
   for(const u of users)await withOrganizationContext(db,u.data.organization.id,tx=>tx.organization.deleteMany({where:{id:u.data.organization.id}}));
   for(const u of users)await db.user.deleteMany({where:{id:u.data.user.id}});
   await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));await db.$disconnect();
  }
 });
});
