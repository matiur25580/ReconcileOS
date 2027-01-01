import {describe,it,expect} from "vitest";
import {matchTransactions,type Candidate} from "./matching.js";
const c=(id:string,amount:bigint,ref:string|null=null):Candidate=>({id,amountMinor:amount,currency:"USD",transactionDate:new Date("2026-12-30"),externalReference:ref});
describe("matching rule v1",()=>{
 it("matches unique exact reference and bigint amount",()=>{expect(matchTransactions([c("l",9007199254740993n,"r")],[c("s",9007199254740993n,"r")]).matched).toHaveLength(1);});
 it("never guesses ambiguous pairs",()=>{expect(matchTransactions([c("a",5n),c("b",5n)],[c("s",5n)]).review).toHaveLength(1);});
 it("prevents many statements claiming one ledger row",()=>{expect(matchTransactions([c("a",5n)],[c("s",5n),c("t",5n)]).matched).toHaveLength(0);});
 it("requires exact date and currency",()=>{const a=c("a",5n); const b=c("b",5n); expect(matchTransactions([a],[{...b,currency:"EUR"},{...b,id:"d",transactionDate:new Date("2026-12-31")}]).matched).toHaveLength(0);});
 it("does not match conflicting references or amounts",()=>{expect(matchTransactions([c("a",5n,"x")],[c("s",5n,"y"),c("t",6n)]).unmatched).toHaveLength(2);});

 it("uses an exact reference to disambiguate otherwise identical amount/date candidates",()=>{
  const result=matchTransactions([c("ledger-a",500n,"ref-a"),c("ledger-b",500n,"ref-b")],[c("statement-a",500n,"ref-b")]);
  expect(result.matched).toEqual([{ledgerId:"ledger-b",statementId:"statement-a",rule:"EXACT_REFERENCE",confidence:1}]);
  expect(result.review).toHaveLength(0);
  expect(result.unmatched).toHaveLength(0);
 });
 it("does not auto-match when several statements compete for one referenced ledger row",()=>{
  const result=matchTransactions([c("ledger-a",500n,"ref-a")],[c("statement-a",500n,"ref-a"),c("statement-b",500n,"ref-a")]);
  expect(result.matched).toHaveLength(0);
  expect(result.review).toHaveLength(2);
 });
 it("keeps same-amount candidates for distinct references isolated",()=>{
  const result=matchTransactions([c("ledger-a",500n,"ref-a"),c("ledger-b",500n,"ref-b")],[c("statement-a",500n,"ref-a"),c("statement-b",500n,"ref-b")]);
  expect(result.matched.map(x=>[x.ledgerId,x.statementId])).toEqual([["ledger-a","statement-a"],["ledger-b","statement-b"]]);
 });

});
