import { describe, expect, it } from "vitest";
import { parseStatement } from "./bank.js";
const header="transactionDate,description,amountMinor,currency,externalReference\n";
describe("bank statement CSV",()=>{
  it("preserves exact amounts and quoted fields",()=>{
    const rows=parseStatement(header+'2026-12-30,"Vendor, Inc.",-9007199254740993,USD,"ref""1"', "USD");
    expect(rows[0]).toMatchObject({description:"Vendor, Inc.",amountMinor:-9007199254740993n,externalReference:'ref"1'});
  });
  it("rejects malformed, empty, invalid date, zero and wrong currency statements",()=>{
    for(const csv of [header,header+'2026-02-30,test,10,USD,ref',header+'2026-12-30,test,0,USD,ref',header+'2026-12-30,test,10,EUR,ref',header+'2026-12-30,"unclosed,10,USD,ref',header+'2026-12-30,test,1e4,USD,ref']){
      expect(()=>parseStatement(csv,"USD")).toThrow();
    }
  });
  it("rejects oversized row counts",()=>{
    expect(()=>parseStatement(header+Array(2001).fill("2026-12-30,test,10,USD,ref").join("\n"),"USD")).toThrow();
  });
});
