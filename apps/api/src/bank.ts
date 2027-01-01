import { createHash } from "node:crypto";
import { Router } from "express";
import { Prisma } from "./generated/prisma/client.js";
import { z } from "zod";
import { prisma } from "./db.js";
import { db as prisma8 } from "./prisma/db.js";
import { requireAuthentication, requireOrganizationMembership, requireRoles } from "./auth.js";
import { withOrganizationContext } from "./tenant-context.js";

const accountInput=z.object({name:z.string().trim().min(1).max(160),bankName:z.string().trim().min(1).max(120),accountMask:z.string().regex(/^[0-9]{4}$/).optional(),currency:z.string().regex(/^[A-Z]{3}$/)}).strict();
const importInput=z.object({fileName:z.string().trim().min(1).max(200).regex(/^[^/\\\x00-\x1f]+\.csv$/i),csv:z.string().min(1).max(500000)}).strict();
const uuid=z.string().uuid();
const listInput=z.object({cursor:uuid.optional(),limit:z.coerce.number().int().min(1).max(100).default(25)}).strict();
const access=[requireAuthentication,requireOrganizationMembership];
const write=[...access,requireRoles("OWNER","ADMIN","FINANCE_MANAGER","ACCOUNTANT")];
type Membership={organizationId:string;userId:string};
const membership=(res:{locals:Record<string,unknown>})=>res.locals.membership as Membership;
const accountSelect={id:true,name:true,bankName:true,accountMask:true,currency:true,isActive:true,createdAt:true} as const;
const importSelect={id:true,bankAccountId:true,fileName:true,fileChecksum:true,status:true,rowCount:true,createdAt:true,completedAt:true} as const;
const columns=["transactionDate","description","amountMinor","currency","externalReference"] as const;
const money=/^-?(0|[1-9]\d{0,18})$/;

function parseRecords(csv:string):string[][] {
  const rows:string[][]=[]; let row:string[]=[]; let field=""; let quoted=false; let closed=false;
  const pushField=()=>{row.push(field);field="";closed=false;if(row.length>5)throw new Error("Too many columns");};
  const pushRow=()=>{pushField();rows.push(row);row=[];if(rows.length>2001)throw new Error("Too many rows");};
  for(let i=0;i<csv.length;i++){
    const c=csv[i]!;
    if(quoted){if(c==='"'){if(csv[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else{if(c==="\n"||c==="\r")throw new Error("Multiline fields are not supported");field+=c;}continue;}
    if(closed&&c!==","&&c!=="\n"&&c!=="\r")throw new Error("Unexpected character after quote");
    if(c==='"'){if(field.length||closed)throw new Error("Unexpected quote");quoted=true;}
    else if(c===",")pushField();
    else if(c==="\n"||c==="\r"){if(c==="\r"&&csv[i+1]==="\n")i++;pushRow();}
    else field+=c;
  }
  if(quoted)throw new Error("Unclosed quote");
  if(field.length||row.length||closed)pushRow();
  return rows;
}
export function parseStatement(csv:string,accountCurrency:string){
  const rows=parseRecords(csv);
  if(rows.length<2||rows[0]?.join(",")!==columns.join(","))throw new Error("Invalid header or empty statement");
  return rows.slice(1).map((row,index)=>{
    const [date,description,amount,currency]=row; const reference=row[4]??"";
    const d=new Date(date??"");
    if(row.length!==5||!date||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==date)throw new Error("Invalid date at row "+(index+2));
    if(!description?.trim()||description.length>500||!amount||!money.test(amount))throw new Error("Invalid transaction at row "+(index+2));
    const n=BigInt(amount);if(n===0n||n< -9223372036854775808n||n>9223372036854775807n||currency!==accountCurrency||reference.length>120)throw new Error("Invalid amount, currency or reference at row "+(index+2));
    return {lineNumber:index+1,transactionDate:d,description,amountMinor:n,currency,externalReference:reference||null,rawData:{transactionDate:date,description,amountMinor:amount,currency,externalReference:reference}};
  });
}
export const bankRouter=Router();
bankRouter.get("/:organizationId/bank-accounts",...access,async(req,res)=>{
  const q=listInput.safeParse(req.query);
  if(!q.success){res.status(400).json({error:"Invalid pagination"});return;}
  const {organizationId}=membership(res);
  const {cursor,limit}=q.data;
  const rows=await prisma8.transaction(async tx=>{
    await tx.query(
      prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
        .returnsRow({set_config:"pg/text@1"}).build(),
    );
    const accounts=tx.orm.public.BankAccount
      .where({organizationId})
      .select("id","name","bankName","accountMask","currency","isActive","createdAt")
      .orderBy(account=>account.id.asc());
    return (cursor?accounts.where(account=>account.id.gt(cursor)).limit(limit+1):accounts.limit(limit+1)).all();
  });
  const hasMore=rows.length>limit;const accounts=rows.slice(0,limit);
  res.json({accounts,nextCursor:hasMore?accounts.at(-1)?.id:null});
});
bankRouter.post("/:organizationId/bank-accounts",...write,async(req,res)=>{
  const input=accountInput.safeParse(req.body);if(!input.success){res.status(400).json({error:"Invalid bank account"});return;}
  const {organizationId,userId}=membership(res);
  try{
    const account=await prisma8.transaction(async tx=>{
      await tx.query(
        prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
          .returnsRow({set_config:"pg/text@1"}).build(),
      );
      const {accountMask,...accountData}=input.data;
      const created=await tx.orm.public.BankAccount
        .select("id","name","bankName","accountMask","currency","isActive","createdAt")
        .create({organizationId,...accountData,...(accountMask!==undefined?{accountMask}:{})});
      await tx.orm.public.AuditEvent.create({
        organizationId,actorId:userId,action:"bank_account.created",
        entityType:"BankAccount",entityId:created.id,metadata:{currency:created.currency},
      });
      return created;
    });
    res.status(201).json({account});
  }catch(e){
    if(e instanceof Error&&"sqlState" in e&&e.sqlState==="23505"){
      res.status(409).json({error:"Bank account name already exists"});return;
    }
    throw e;
  }
});
bankRouter.post("/:organizationId/bank-accounts/:bankAccountId/statement-imports",...write,async(req,res)=>{
  const id=uuid.safeParse(req.params.bankAccountId),input=importInput.safeParse(req.body);
  if(!id.success||!input.success){res.status(400).json({error:"Invalid import request"});return;}
  const {organizationId,userId}=membership(res);
  const checksum=createHash("sha256").update(input.data.csv,"utf8").digest("hex");
  try{
    const statement=await prisma8.transaction(async tx=>{
      await tx.query(
        prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
          .returnsRow({set_config:"pg/text@1"}).build(),
      );
      const accounts=await tx.orm.public.BankAccount
        .where({id:id.data,organizationId,isActive:true})
        .select("currency")
        .limit(1)
        .all();
      const account=accounts[0];
      if(!account)return null;
      const lines=parseStatement(input.data.csv,account.currency);
      const created=await tx.orm.public.StatementImport
        .select("id","bankAccountId","fileName","fileChecksum","status","rowCount","createdAt","completedAt")
        .create({
          organizationId,bankAccountId:id.data,createdById:userId,
          fileName:input.data.fileName,fileChecksum:checksum,status:"COMPLETED",
          rowCount:lines.length,completedAt:new Date(),
        });
      for(const line of lines){
        await tx.orm.public.StatementLine.create({
          organizationId,importId:created.id,lineNumber:line.lineNumber,
          transactionDate:line.transactionDate,description:line.description,
          amountMinor:line.amountMinor,currency:line.currency,
          ...(line.externalReference!==null?{externalReference:line.externalReference}:{}),
          rawData:line.rawData,
        });
      }
      await tx.orm.public.AuditEvent.create({
        organizationId,actorId:userId,action:"statement_import.completed",
        entityType:"StatementImport",entityId:created.id,
        metadata:{bankAccountId:id.data,rowCount:lines.length,checksum},
      });
      return created;
    });
    if(!statement){res.status(404).json({error:"Active bank account not found"});return;}
    res.status(201).json({statement});
  }catch(e){
    if(e instanceof Error&&"sqlState" in e&&e.sqlState==="23505"){
      res.status(409).json({error:"Statement content already imported"});return;
    }
    if(e instanceof Error&&/Invalid header|Invalid date|Invalid transaction|Invalid amount|Too many|Unclosed quote|Unexpected|Multiline/.test(e.message)){
      res.status(422).json({error:e.message});return;
    }
    throw e;
  }
});
bankRouter.get("/:organizationId/statement-imports",...access,async(req,res)=>{
  const q=listInput.safeParse(req.query);
  if(!q.success){res.status(400).json({error:"Invalid pagination"});return;}
  const {organizationId}=membership(res);
  const {cursor,limit}=q.data;
  const rows=await prisma8.transaction(async tx=>{
    await tx.query(
      prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
        .returnsRow({set_config:"pg/text@1"}).build(),
    );
    const imports=tx.orm.public.StatementImport
      .where({organizationId})
      .select("id","bankAccountId","fileName","fileChecksum","status","rowCount","createdAt","completedAt")
      .orderBy(statement=>statement.id.asc());
    return (cursor?imports.where(statement=>statement.id.gt(cursor)).limit(limit+1):imports.limit(limit+1)).all();
  });
  const hasMore=rows.length>limit;const imports=rows.slice(0,limit);
  res.json({imports,nextCursor:hasMore?imports.at(-1)?.id:null});
});

bankRouter.get("/:organizationId/statement-imports/:importId/lines",...access,async(req,res)=>{
  const id=uuid.safeParse(req.params.importId);
  if(!id.success){res.status(400).json({error:"Invalid statement import ID"});return;}
  const {organizationId}=membership(res);
  const result=await prisma8.transaction(async tx=>{
    await tx.query(
      prisma8.raw.sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`
        .returnsRow({set_config:"pg/text@1"}).build(),
    );
    const statement=await tx.orm.public.StatementImport
      .where({id:id.data,organizationId})
      .select("id")
      .limit(1)
      .all();
    if(statement.length===0)return null;
    return tx.orm.public.StatementLine
      .where({organizationId,importId:id.data})
      .select("id","lineNumber","transactionDate","description","amountMinor","currency","externalReference")
      .orderBy(line=>line.lineNumber.asc())
      .limit(2000)
      .all();
  });
  if(!result){res.status(404).json({error:"Statement import not found"});return;}
  res.json({lines:result.map(line=>({...line,transactionDate:String(line.transactionDate),amountMinor:line.amountMinor.toString()}))});
});
