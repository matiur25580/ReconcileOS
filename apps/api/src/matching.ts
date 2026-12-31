export type Candidate = { id:string; amountMinor:bigint; currency:string; transactionDate:Date; externalReference:string|null };
export type Decision = { ledgerId:string; statementId:string; rule:"EXACT_REFERENCE"|"EXACT_AMOUNT_DATE"; confidence:1 };
export type Review = { statementId:string; candidateLedgerIds:string[] };
const key=(x:Candidate)=>JSON.stringify([x.currency,x.amountMinor.toString(),x.transactionDate.toISOString().slice(0,10)]);
export function matchTransactions(ledger:Candidate[], statements:Candidate[]) {
  const groups=new Map<string,Candidate[]>();
  for(const l of ledger) groups.set(key(l),[...(groups.get(key(l))??[]),l]);
  const candidates=new Map<string,{line:Candidate; ledger:Candidate[]}>();
  const reverse=new Map<string,number>();
  for(const line of statements) {
    const possible=(groups.get(key(line))??[]).filter(l=>!(l.externalReference&&line.externalReference)||l.externalReference===line.externalReference);
    candidates.set(line.id,{line,ledger:possible});
    for(const l of possible) reverse.set(l.id,(reverse.get(l.id)??0)+1);
  }
  const matched:Decision[]=[]; const review:Review[]=[]; const unmatched:string[]=[];
  for(const {line,ledger:possible} of candidates.values()) {
    if(!possible.length) { unmatched.push(line.id); continue; }
    const only=possible[0]!;
    if(possible.length===1&&reverse.get(only.id)===1) {
      matched.push({ledgerId:only.id,statementId:line.id,rule:only.externalReference&&line.externalReference?"EXACT_REFERENCE":"EXACT_AMOUNT_DATE",confidence:1});
    } else review.push({statementId:line.id,candidateLedgerIds:possible.map(l=>l.id)});
  }
  return {matched,review,unmatched};
}
