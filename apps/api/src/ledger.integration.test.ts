import { createServer, type Server } from "node:http";
import { createPrismaClient } from "./db.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { withOrganizationContext } from "./tenant-context.js";

const prisma = createPrismaClient();
describe.skipIf(!process.env.DATABASE_URL)("ledger API", () => {
  let server:Server, base:string, org:string, other:string, user:string, otherUser:string, cookie:string, otherCookie:string, account:string;
  beforeAll(async () => {
    await prisma.$connect(); server=createServer(createApp());
    await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
    const address=server.address(); if(!address || typeof address==="string") throw new Error("No port");
    base="http://127.0.0.1:"+address.port+"/api/v1";
    async function register(email:string) {
      const r=await fetch(base+"/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email,displayName:"Ledger Tester",password:"Correct-Horse-Battery-42!",organizationName:"Ledger Test"})});
      expect(r.status).toBe(201); return {body:await r.json() as {organization:{id:string};user:{id:string}},cookie:r.headers.get("set-cookie")!.split(";")[0]!};
    }
    const a=await register("ledger-"+crypto.randomUUID()+"@example.test");
    const b=await register("ledger-"+crypto.randomUUID()+"@example.test");
    org=a.body.organization.id; user=a.body.user.id; cookie=a.cookie; other=b.body.organization.id; otherUser=b.body.user.id; otherCookie=b.cookie;
    await withOrganizationContext(prisma,org,tx=>tx.membership.create({data:{organizationId:org,userId:otherUser,role:"FINANCE_MANAGER"}}));
  });
  afterAll(async () => {
    for(const id of [org,other]) if(id) await withOrganizationContext(prisma,id,tx=>tx.organization.deleteMany({where:{id}}));
    for(const id of [user,otherUser]) if(id) await prisma.user.deleteMany({where:{id}});
    await new Promise<void>((r,j)=>server.close(e=>e?j(e):r())); await prisma.$disconnect();
  });
  function call(path:string,body?:unknown, method="POST", sessionCookie=cookie) { return fetch(base+"/organizations/"+org+"/"+path,{method,headers:{cookie:sessionCookie,...(body ? {"content-type":"application/json"}:{})},...(body ? {body:JSON.stringify(body)}:{})}); }
  it("creates accounts, rejects duplicates and records audit atomically", async () => {
    const a=await call("ledger-accounts",{code:"CASH",name:"Cash",currency:"USD"});
    expect(a.status).toBe(201); account=(await a.json() as {account:{id:string}}).account.id;
    expect((await call("ledger-accounts",{code:"CASH",name:"Duplicate",currency:"USD"})).status).toBe(409);
    const concurrent = await Promise.all([
      call("ledger-accounts",{code:"RACE",name:"Race A",currency:"USD"}),
      call("ledger-accounts",{code:"RACE",name:"Race B",currency:"USD"}),
    ]);
    expect(concurrent.map(response=>response.status).sort()).toEqual([201,409]);
    const raceAccount = (await concurrent.find(response=>response.status===201)!.json() as {account:{id:string}}).account;
    const raceEvents = await withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityId:raceAccount.id,action:"ledger_account.created"}}));
    expect(raceEvents).toHaveLength(1);
    for (const [code, name] of [["RESERVE", "Reserve"], ["CLEARING", "Clearing"]] as const) {
      expect((await call("ledger-accounts", { code, name, currency: "USD" })).status).toBe(201);
    }
    const firstPage = await call("ledger-accounts?limit=1", undefined, "GET");
    expect(firstPage.status).toBe(200);
    const firstPageBody = await firstPage.json() as { accounts: Array<{ id: string }>; nextCursor: string | null };
    expect(firstPageBody.accounts).toHaveLength(1);
    expect(firstPageBody.nextCursor).toBe(firstPageBody.accounts[0]?.id);
    const secondPage = await call("ledger-accounts?limit=1&cursor=" + firstPageBody.nextCursor, undefined, "GET");
    expect(secondPage.status).toBe(200);
    const secondPageBody = await secondPage.json() as { accounts: Array<{ id: string }>; nextCursor: string | null };
    expect(secondPageBody.accounts).toHaveLength(1);
    expect(secondPageBody.accounts[0]?.id).not.toBe(firstPageBody.accounts[0]?.id);
    expect((await fetch(base + "/organizations/" + other + "/ledger-accounts", { headers: { cookie } })).status).toBe(403);
    const events=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityId:account}}));
    expect(events).toHaveLength(1); expect(events[0]?.action).toBe("ledger_account.created");
  });
  it("validates exact money, dates, currency, tenant boundaries and source idempotency", async () => {
    const valid={ledgerAccountId:account,description:"Payment",amountMinor:"9007199254740993",currency:"USD",transactionDate:"2026-12-30",sourceKey:"source-1"};
    expect((await call("ledger-transactions",{...valid,amountMinor:900})).status).toBe(400);
    expect((await call("ledger-transactions",{...valid,transactionDate:"2026-02-30"})).status).toBe(400);
    expect((await call("ledger-transactions",{...valid,amountMinor:"9223372036854775808"})).status).toBe(400);
    expect((await call("ledger-transactions",{...valid,currency:"EUR"})).status).toBe(422);
    expect((await call("ledger-transactions",{...valid,ledgerAccountId:crypto.randomUUID()})).status).toBe(404);
    expect((await fetch(base+"/organizations/"+other+"/ledger-accounts",{headers:{cookie}})).status).toBe(403);
    const r=await call("ledger-transactions",valid); expect(r.status).toBe(201);
    const body=await r.json(); expect(body).toMatchObject({transaction:{amountMinor:valid.amountMinor,status:"PENDING"}});
    expect((await call("ledger-transactions",valid)).status).toBe(409);
    const list=await call("ledger-transactions?limit=1",undefined,"GET");
    expect(list.status).toBe(200); expect(await list.json()).toMatchObject({transactions:[{amountMinor:valid.amountMinor}],nextCursor:null});
    expect((await call("ledger-accounts?limit=101",undefined,"GET")).status).toBe(400);
    const bankResponse=await call("bank-accounts",{name:"Operating Bank",bankName:"Test Bank",currency:"USD",accountMask:"1234"});
    expect(bankResponse.status).toBe(201);
    const bank=(await bankResponse.json() as {account:{id:string}}).account;
    const bankAudit=()=>withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityId:bank.id,action:"bank_account.created"}}));
    expect(await bankAudit()).toHaveLength(1);
    expect((await call("bank-accounts",{name:"Operating Bank",bankName:"Duplicate Bank",currency:"USD"})).status).toBe(409);
    expect(await bankAudit()).toHaveLength(1);
    const concurrentBankCreates=await Promise.all([
      call("bank-accounts",{name:"Concurrent Bank",bankName:"Bank A",currency:"USD"}),
      call("bank-accounts",{name:"Concurrent Bank",bankName:"Bank B",currency:"USD"}),
    ]);
    expect(concurrentBankCreates.map(response=>response.status).sort()).toEqual([201,409]);
    const concurrentBank=(await concurrentBankCreates.find(response=>response.status===201)!.json() as {account:{id:string}}).account;
    const concurrentBankAudits=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityId:concurrentBank.id,action:"bank_account.created"}}));
    expect(concurrentBankAudits).toHaveLength(1);
    for (const suffix of ["Savings", "Reserve"]) {
      const created = await call("bank-accounts", { name: suffix, bankName: "Test Bank", currency: "USD" });
      expect(created.status).toBe(201);
    }
    const bankPageOne = await call("bank-accounts?limit=1", undefined, "GET");
    expect(bankPageOne.status).toBe(200);
    const bankPageOneBody = await bankPageOne.json() as { accounts: Array<{ id: string }>; nextCursor: string | null };
    expect(bankPageOneBody.accounts).toHaveLength(1);
    expect(bankPageOneBody.nextCursor).toBe(bankPageOneBody.accounts[0]?.id);
    const bankPageTwo = await call("bank-accounts?limit=1&cursor=" + bankPageOneBody.nextCursor, undefined, "GET");
    expect(bankPageTwo.status).toBe(200);
    const bankPageTwoBody = await bankPageTwo.json() as { accounts: Array<{ id: string }>; nextCursor: string | null };
    expect(bankPageTwoBody.accounts).toHaveLength(1);
    expect(bankPageTwoBody.accounts[0]?.id).not.toBe(bankPageOneBody.accounts[0]?.id);
    expect((await call("bank-accounts?limit=0", undefined, "GET")).status).toBe(400);
    expect((await call("bank-accounts?cursor=invalid", undefined, "GET")).status).toBe(400);
    expect((await fetch(base + "/organizations/" + other + "/bank-accounts?limit=1", { headers: { cookie } })).status).toBe(403);
    const path="bank-accounts/"+bank.id+"/statement-imports";
    const csv="transactionDate,description,amountMinor,currency,externalReference\\n2026-12-30,Payment,-9007199254740993,USD,ref1".replace("\\n","\n");
    const invalid=await call(path,{fileName:"bad.csv",csv:csv.replace("USD,ref1","EUR,ref1")});
    expect(invalid.status).toBe(422);
    const imported=await call(path,{fileName:"statement.csv",csv});
    expect(imported.status).toBe(201);
    const statement=(await imported.json() as {statement:{id:string;rowCount:number}}).statement;
    expect(statement.rowCount).toBe(1);
    expect((await call(path,{fileName:"renamed.csv",csv})).status).toBe(409);
    const importAuditCount=()=>withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{entityType:"StatementImport",action:"statement_import.completed"}}));
    const beforeConcurrent=await importAuditCount();
    const beforeImportRows=await withOrganizationContext(prisma,org,tx=>tx.statementImport.count());
    const beforeStatementLines=await withOrganizationContext(prisma,org,tx=>tx.statementLine.count());
    const concurrentCsv="transactionDate,description,amountMinor,currency,externalReference\n2026-12-31,Concurrent duplicate,700,USD,concurrent";
    const concurrentImports=await Promise.all([
      call(path,{fileName:"concurrent-a.csv",csv:concurrentCsv}),
      call(path,{fileName:"concurrent-b.csv",csv:concurrentCsv}),
    ]);
    expect(concurrentImports.map(response=>response.status).sort()).toEqual([201,409]);
    expect(await importAuditCount()).toBe(beforeConcurrent+1);
    expect(await withOrganizationContext(prisma,org,tx=>tx.statementImport.count())).toBe(beforeImportRows+1);
    expect(await withOrganizationContext(prisma,org,tx=>tx.statementLine.count())).toBe(beforeStatementLines+1);
    const inactiveBankResponse=await call("bank-accounts",{name:"Inactive Bank",bankName:"Test Bank",currency:"USD"});
    expect(inactiveBankResponse.status).toBe(201);
    const inactiveBank=(await inactiveBankResponse.json() as {account:{id:string}}).account;
    await withOrganizationContext(prisma,org,tx=>tx.bankAccount.update({where:{id:inactiveBank.id},data:{isActive:false}}));
    expect((await call("bank-accounts/"+inactiveBank.id+"/statement-imports",{fileName:"inactive.csv",csv})).status).toBe(404);
    const otherOrgBank=await withOrganizationContext(prisma,other,tx=>tx.bankAccount.create({data:{organizationId:other,name:"Private Bank",bankName:"Other Bank",currency:"USD"}}));
    expect((await call("bank-accounts/"+otherOrgBank.id+"/statement-imports",{fileName:"foreign.csv",csv})).status).toBe(404);
    expect((await call("statement-imports",undefined,"GET")).status).toBe(200);
    const stored=await withOrganizationContext(prisma,org,tx=>tx.statementLine.findMany({where:{importId:statement.id}}));
    expect(stored[0]?.amountMinor).toBe(-9007199254740993n);
    const audits=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityId:statement.id}}));
    expect(audits).toHaveLength(1);
    const matchingCsv="transactionDate,description,amountMinor,currency,externalReference\n2026-12-30,Payment,9007199254740993,USD,";
    const matchingImport=await call(path,{fileName:"matching.csv",csv:matchingCsv});
    expect(matchingImport.status).toBe(201);
    const importId=(await matchingImport.json() as {statement:{id:string}}).statement.id;
    const importPageOne = await call("statement-imports?limit=1", undefined, "GET");
    expect(importPageOne.status).toBe(200);
    const importPageOneBody = await importPageOne.json() as { imports: Array<{ id: string }>; nextCursor: string | null };
    expect(importPageOneBody.imports).toHaveLength(1);
    expect(importPageOneBody.nextCursor).toBe(importPageOneBody.imports[0]?.id);
    const importPageTwo = await call("statement-imports?limit=1&cursor=" + importPageOneBody.nextCursor, undefined, "GET");
    expect(importPageTwo.status).toBe(200);
    const importPageTwoBody = await importPageTwo.json() as { imports: Array<{ id: string }>; nextCursor: string | null };
    expect(importPageTwoBody.imports).toHaveLength(1);
    expect(importPageTwoBody.imports[0]?.id).not.toBe(importPageOneBody.imports[0]?.id);
    expect(importPageTwoBody.nextCursor).toBeTypeOf("string");
    expect(new Set([importPageOneBody.imports[0]?.id, importPageTwoBody.imports[0]?.id]).size).toBe(2);
    expect((await call("statement-imports?limit=101", undefined, "GET")).status).toBe(400);
    expect((await call("statement-imports?cursor=invalid", undefined, "GET")).status).toBe(400);
    expect((await fetch(base + "/organizations/" + other + "/statement-imports?limit=1", { headers: { cookie } })).status).toBe(403);
    const lineResponse=await call("statement-imports/"+importId+"/lines",undefined,"GET");
    expect(lineResponse.status).toBe(200);
    expect(await lineResponse.json()).toMatchObject({lines:[{lineNumber:1,amountMinor:"9007199254740993",currency:"USD"}]});
    const runResponse=await call("reconciliation-runs",{importId,ledgerAccountId:account});
    expect(runResponse.status, `Automatic reconciliation unexpectedly returned ${runResponse.status}: ${await runResponse.clone().text()}`).toBe(201);
    const run=(await runResponse.json() as {runId:string}).runId;
    expect((await call("reconciliation-runs",{importId,ledgerAccountId:account})).status).toBe(409);

    const concurrentRunLedgerResponse=await call("ledger-transactions",{ledgerAccountId:account,description:"Concurrent automatic reconciliation",amountMinor:"987654",currency:"USD",transactionDate:"2026-12-31",sourceKey:"automatic-concurrency-ledger"});
    expect(concurrentRunLedgerResponse.status).toBe(201);
    const concurrentRunImportResponse=await call(path,{fileName:"automatic-concurrency.csv",csv:"transactionDate,description,amountMinor,currency,externalReference\n2026-12-31,Concurrent automatic run,987654,USD,automatic-race"});
    expect(concurrentRunImportResponse.status).toBe(201);
    const concurrentRunImportId=(await concurrentRunImportResponse.json() as {statement:{id:string}}).statement.id;
    const beforeAutomaticRuns=await withOrganizationContext(prisma,org,tx=>tx.reconciliationRun.count());
    const beforeAutomaticAudits=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{action:"reconciliation.completed"}}));
    const concurrentAutomaticRuns=await Promise.all([
      call("reconciliation-runs",{importId:concurrentRunImportId,ledgerAccountId:account}),
      call("reconciliation-runs",{importId:concurrentRunImportId,ledgerAccountId:account}),
    ]);
    expect(concurrentAutomaticRuns.map(response=>response.status).sort()).toEqual([201,409]);
    const successfulAutomaticRun=await concurrentAutomaticRuns.find(response=>response.status===201)!.json() as {runId:string};
    const rejectedAutomaticRun=await concurrentAutomaticRuns.find(response=>response.status===409)!.json() as {runId:string};
    expect(rejectedAutomaticRun.runId).toBe(successfulAutomaticRun.runId);
    expect(await withOrganizationContext(prisma,org,tx=>tx.reconciliationRun.count())).toBe(beforeAutomaticRuns+1);
    expect(await withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{action:"reconciliation.completed"}}))).toBe(beforeAutomaticAudits+1);
    const concurrentRunRecord=await withOrganizationContext(prisma,org,tx=>tx.reconciliationRun.findUniqueOrThrow({where:{id:successfulAutomaticRun.runId}}));
    expect(concurrentRunRecord.status).toBe("COMPLETED");
    const matchResponse=await call("reconciliation-runs/"+run+"/matches",undefined,"GET");
    expect(matchResponse.status).toBe(200);
    const matchBody=await matchResponse.json() as {matches:Array<{status:string;explanation:{rule:string}}>};
    expect(matchBody.matches).toHaveLength(1);expect(matchBody.matches[0]?.status).toBe("CONFIRMED");
    const confirmed=await withOrganizationContext(prisma,org,tx=>tx.reconciliationMatch.findFirst({where:{runId:run,status:"CONFIRMED"}}));
    expect(confirmed).not.toBeNull();
    await expect(withOrganizationContext(prisma,org,tx=>tx.reconciliationMatch.create({data:{organizationId:org,runId:run,ledgerTransactionId:confirmed!.ledgerTransactionId,statementLineId:confirmed!.statementLineId,status:"CONFIRMED",explanation:"Duplicate confirmed match must be rejected"}}))).rejects.toMatchObject({code:"P2002"});
    expect((await call("reconciliation-dashboard",undefined,"GET")).status).toBe(200);
    const raceLedger=await call("ledger-transactions",{ledgerAccountId:account,description:"Concurrent manual settlement",amountMinor:"2500",currency:"USD",transactionDate:"2026-12-30",sourceKey:"manual-race"});
    expect(raceLedger.status).toBe(201);
    const raceLedgerId=(await raceLedger.json() as {transaction:{id:string}}).transaction.id;
    const raceImport=await call(path,{fileName:"manual-race.csv",csv:"transactionDate,description,amountMinor,currency,externalReference\n2026-12-30,Concurrent manual settlement,2500,USD,race-ref"});
    expect(raceImport.status).toBe(201);
    const raceImportId=(await raceImport.json() as {statement:{id:string}}).statement.id;
    const raceLines=await call("statement-imports/"+raceImportId+"/lines",undefined,"GET");
    const raceLineId=(await raceLines.json() as {lines:Array<{id:string}>}).lines[0]!.id;
    const manualBody={statementLineId:raceLineId,ledgerTransactionId:raceLedgerId,reason:"Verified concurrent duplicate request"};
    const concurrent=await Promise.all([call("reconciliation-matches/manual",manualBody),call("reconciliation-matches/manual",manualBody)]);

    expect(concurrent.map(x=>x.status).sort()).toEqual([201,409]);

    const guardedLedgerResponse=await call("ledger-transactions",{ledgerAccountId:account,description:"Pending import guard",amountMinor:"4100",currency:"USD",transactionDate:"2026-12-31",sourceKey:"manual-import-guard"});
    expect(guardedLedgerResponse.status).toBe(201);
    const guardedLedgerId=(await guardedLedgerResponse.json() as {transaction:{id:string}}).transaction.id;
    const guardedImportResponse=await call(path,{fileName:"manual-import-guard.csv",csv:"transactionDate,description,amountMinor,currency,externalReference\n2026-12-31,Pending import guard,4100,USD,guard-ref"});
    expect(guardedImportResponse.status).toBe(201);
    const guardedImportId=(await guardedImportResponse.json() as {statement:{id:string}}).statement.id;
    const guardedLine=await withOrganizationContext(prisma,org,tx=>tx.statementLine.findFirstOrThrow({where:{importId:guardedImportId}}));
    await withOrganizationContext(prisma,org,tx=>tx.statementImport.update({where:{id:guardedImportId},data:{status:"PROCESSING"}}));
    const guardedMatchBody={statementLineId:guardedLine.id,ledgerTransactionId:guardedLedgerId,reason:"Wait until statement import completes"};
    const matchesBeforeGuard=await withOrganizationContext(prisma,org,tx=>tx.reconciliationMatch.count({where:{OR:[{statementLineId:guardedLine.id},{ledgerTransactionId:guardedLedgerId}]}}));
    const runsBeforeGuard=await withOrganizationContext(prisma,org,tx=>tx.reconciliationRun.count());
    const auditBeforeGuard=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{action:"reconciliation.manual_match"}}));
    const blockedManualMatch=await call("reconciliation-matches/manual",guardedMatchBody);
    expect(blockedManualMatch.status).toBe(422);
    expect(await withOrganizationContext(prisma,org,tx=>tx.ledgerTransaction.findUniqueOrThrow({where:{id:guardedLedgerId}})).then(x=>x.status)).toBe("PENDING");
    expect(await withOrganizationContext(prisma,org,tx=>tx.reconciliationMatch.count({where:{OR:[{statementLineId:guardedLine.id},{ledgerTransactionId:guardedLedgerId}]}}))).toBe(matchesBeforeGuard);
    expect(await withOrganizationContext(prisma,org,tx=>tx.reconciliationRun.count())).toBe(runsBeforeGuard);
    expect(await withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{action:"reconciliation.manual_match"}}))).toBe(auditBeforeGuard);

    await withOrganizationContext(prisma,org,tx=>tx.statementImport.update({where:{id:guardedImportId},data:{status:"COMPLETED"}}));
    const allowedManualMatch=await call("reconciliation-matches/manual",guardedMatchBody);
    expect(allowedManualMatch.status).toBe(201);
    expect(await withOrganizationContext(prisma,org,tx=>tx.ledgerTransaction.findUniqueOrThrow({where:{id:guardedLedgerId}})).then(x=>x.status)).toBe("MATCHED");
    expect(await withOrganizationContext(prisma,org,tx=>tx.auditEvent.count({where:{action:"reconciliation.manual_match"}}))).toBe(auditBeforeGuard+1);

    const exceptionImportResponse=await call(path,{fileName:"exception-queue.csv",csv:"transactionDate,description,amountMinor,currency,externalReference\n2026-12-31,Unmatched statement item,7777,USD,exception-ref"});
    expect(exceptionImportResponse.status).toBe(201);
    const exceptionImportId=(await exceptionImportResponse.json() as {statement:{id:string}}).statement.id;
    const exceptionRunResponse=await call("reconciliation-runs",{importId:exceptionImportId,ledgerAccountId:account});
    expect(exceptionRunResponse.status).toBe(201);
    const exceptionList=await call("reconciliation-exceptions?limit=1&status=OPEN",undefined,"GET");
    expect(exceptionList.status).toBe(200);
    const exceptionPage=await exceptionList.json() as {exceptions:Array<{id:string;status:string;reasonCode:string}>;nextCursor:string|null};
    expect(exceptionPage.exceptions).toHaveLength(1);
    expect(exceptionPage.exceptions[0]).toMatchObject({status:"OPEN",reasonCode:"UNMATCHED_STATEMENT"});
    expect(exceptionPage.nextCursor).toBeNull();
    const exceptionDetail=await call("reconciliation-exceptions/"+exceptionPage.exceptions[0]!.id,undefined,"GET");
    expect(exceptionDetail.status).toBe(200);
    expect(await exceptionDetail.json()).toMatchObject({exception:{id:exceptionPage.exceptions[0]!.id,status:"OPEN"},auditEvents:[]});
    expect((await call("reconciliation-exceptions?status=INVALID",undefined,"GET")).status).toBe(400);
    expect((await fetch(base+"/organizations/"+other+"/reconciliation-exceptions",{headers:{cookie}})).status).toBe(403);
    const secondExceptionImport=await call(path,{fileName:"exception-queue-second.csv",csv:"transactionDate,description,amountMinor,currency,externalReference\n2026-12-31,Second unmatched item,8888,USD,exception-ref-2"});
    expect(secondExceptionImport.status).toBe(201);
    const secondExceptionImportId=(await secondExceptionImport.json() as {statement:{id:string}}).statement.id;
    expect((await call("reconciliation-runs",{importId:secondExceptionImportId,ledgerAccountId:account})).status).toBe(201);
    const exceptionFirstPage=await call("reconciliation-exceptions?limit=1&status=OPEN",undefined,"GET");
    expect(exceptionFirstPage.status).toBe(200);
    const exceptionFirstPageBody=await exceptionFirstPage.json() as {exceptions:Array<{id:string}>;nextCursor:string|null};
    expect(exceptionFirstPageBody.exceptions).toHaveLength(1);
    expect(exceptionFirstPageBody.nextCursor).toBe(exceptionFirstPageBody.exceptions[0]?.id);
    expect(exceptionFirstPageBody.nextCursor).not.toBeNull();
    const exceptionSecondPage=await call("reconciliation-exceptions?limit=1&status=OPEN&cursor="+exceptionFirstPageBody.nextCursor,undefined,"GET");
    expect(exceptionSecondPage.status).toBe(200);
    const exceptionSecondPageBody=await exceptionSecondPage.json() as {exceptions:Array<{id:string}>;nextCursor:string|null};
    expect(exceptionSecondPageBody.exceptions).toHaveLength(1);
    expect(exceptionSecondPageBody.exceptions[0]?.id).not.toBe(exceptionFirstPageBody.exceptions[0]?.id);
    expect(exceptionSecondPageBody.nextCursor).toBeNull();
    expect((await call("reconciliation-exceptions?cursor=invalid",undefined,"GET")).status).toBe(400);
    const selfDecision=await call("reconciliation-exceptions/"+exceptionFirstPageBody.exceptions[0]!.id+"/decision",{decision:"APPROVE",comment:"Review must be performed by a separate authorized user"});
    expect(selfDecision.status).toBe(403);
    const reviewerDecision=await call("reconciliation-exceptions/"+exceptionFirstPageBody.exceptions[0]!.id+"/decision",{decision:"REJECT",comment:"Supporting documentation does not justify this exception"}, "POST", otherCookie);
    expect(reviewerDecision.status).toBe(200);
    expect(await reviewerDecision.json()).toMatchObject({exceptionStatus:"IN_REVIEW"});
    const reviewedException=await call("reconciliation-exceptions/"+exceptionFirstPageBody.exceptions[0]!.id,undefined,"GET");
    expect(reviewedException.status).toBe(200);
    expect(await reviewedException.json()).toMatchObject({exception:{status:"IN_REVIEW",approvals:[{status:"REJECTED",actorId:otherUser}]}});
    const rejectionAudit=await withOrganizationContext(prisma,org,tx=>tx.auditEvent.findMany({where:{entityType:"ReconciliationException",entityId:exceptionFirstPageBody.exceptions[0]!.id,action:"reconciliation_exception.rejected"}}));
    expect(rejectionAudit).toHaveLength(1);

    for (const [sourceKey, amountMinor] of [["pagination-a", "3100"], ["pagination-b", "3200"]] as const) {
      const created = await call("ledger-transactions", {
        ledgerAccountId: account,
        description: "Pagination verification",
        amountMinor,
        currency: "USD",
        transactionDate: "2026-12-31",
        sourceKey,
      });
      expect(created.status).toBe(201);
    }
    const transactionPageOne = await call("ledger-transactions?limit=1&accountId=" + account, undefined, "GET");
    expect(transactionPageOne.status).toBe(200);
    const transactionPageOneBody = await transactionPageOne.json() as {
      transactions: Array<{ id: string; amountMinor: string }>;
      nextCursor: string | null;
    };
    expect(transactionPageOneBody.transactions).toHaveLength(1);
    expect(transactionPageOneBody.nextCursor).toBe(transactionPageOneBody.transactions[0]?.id);
    expect(typeof transactionPageOneBody.transactions[0]?.amountMinor).toBe("string");
    const transactionPageTwo = await call(
      "ledger-transactions?limit=1&accountId=" + account + "&cursor=" + transactionPageOneBody.nextCursor,
      undefined,
      "GET",
    );
    expect(transactionPageTwo.status).toBe(200);
    const transactionPageTwoBody = await transactionPageTwo.json() as {
      transactions: Array<{ id: string; amountMinor: string }>;
      nextCursor: string | null;
    };
    expect(transactionPageTwoBody.transactions).toHaveLength(1);
    expect(transactionPageTwoBody.transactions[0]?.id).not.toBe(transactionPageOneBody.transactions[0]?.id);
    const emptyAccountFilter = await call("ledger-transactions?accountId=" + crypto.randomUUID(), undefined, "GET");
    expect(emptyAccountFilter.status).toBe(200);
    expect(await emptyAccountFilter.json()).toMatchObject({ transactions: [], nextCursor: null });
    expect((await fetch(base + "/organizations/" + other + "/ledger-transactions", { headers: { cookie } })).status).toBe(403);

    await withOrganizationContext(prisma,org,tx=>tx.membership.update({where:{organizationId_userId:{organizationId:org,userId:user}},data:{role:"AUDITOR"}}));
    expect((await call("ledger-accounts",undefined,"GET")).status).toBe(200);
    expect((await call("bank-accounts",undefined,"GET")).status).toBe(200);
    expect((await call("bank-accounts",{name:"Denied",bankName:"Bank",currency:"USD"})).status).toBe(403);
    expect((await call("ledger-accounts",{code:"DENIED",name:"Denied",currency:"USD"})).status).toBe(403);
    expect((await call("ledger-transactions",{...valid,sourceKey:"denied"})).status).toBe(403);
  });
});
