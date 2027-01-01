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
  it("accepts signed BIGINT boundary values without precision loss",()=>{
    const rows=parseStatement(
      header+"2026-12-30,minimum,-9223372036854775808,USD,\\n"+
      "2026-12-30,maximum,9223372036854775807,USD,",
      "USD",
    );
    expect(rows.map(row=>row.amountMinor)).toEqual([
      -9223372036854775808n,
      9223372036854775807n,
    ]);
  });
  it("rejects signed BIGINT overflow and malformed CSV quoting",()=>{
    for(const csv of [
      header+"2026-12-30,too positive,9223372036854775808,USD,ref",
      header+"2026-12-30,too negative,-9223372036854775809,USD,ref",
      header+'2026-12-30,"quoted"tail,10,USD,ref',
      header+'2026-12-30,"multiline\\nvalue",10,USD,ref',
      header+"2026-12-30,test,10,USD,ref,extra",
    ]){
      expect(()=>parseStatement(csv,"USD")).toThrow();
    }
  });
  it("parses CRLF records and escaped quotes",()=>{
    const rows=parseStatement(
      'transactionDate,description,amountMinor,currency,externalReference\\r\\n'+
      '2026-12-30,"Vendor ""North""",1250,USD,INV-42\\r\\n',
      "USD",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      description:'Vendor "North"',
      amountMinor:1250n,
      externalReference:"INV-42",
    });
  });
  it("rejects oversized row counts",()=>{
    expect(()=>parseStatement(header+Array(2001).fill("2026-12-30,test,10,USD,ref").join("\n"),"USD")).toThrow();
  });
});
