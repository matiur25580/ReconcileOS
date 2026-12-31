const json={description:"JSON response",content:{"application/json":{schema:{type:"object",additionalProperties:true}}}};
const error={description:"Request failed",content:{"application/json":{schema:{type:"object",required:["error"],properties:{error:{type:"string"}}}}}};
const cookie=[{sessionCookie:[]}];
const operation=(summary:string,success=200,secured=true,write=false)=>({summary,...(secured?{security:cookie}:{}),...(write?{requestBody:{required:true,content:{"application/json":{schema:{type:"object",additionalProperties:true}}}}}:{}),responses:{[String(success)]:json,"400":error,...(secured?{"401":error,"403":error}:{}),"404":error,"409":error,"422":error,"429":error,"500":error}});
const page=[{in:"query",name:"cursor",schema:{type:"string",format:"uuid"}},{in:"query",name:"limit",schema:{type:"integer",minimum:1,maximum:100,default:25}}];
const org={in:"path",name:"organizationId",required:true,schema:{type:"string",format:"uuid"}};
const param=(name:string)=>({in:"path",name,required:true,schema:{type:"string",format:"uuid"}});
const base="/api/v1";
const orgPath=(path:string)=>base+"/organizations/{organizationId}"+path;
const orgItem=(path:string,method:string,summary:string,status=200,write=false,parameters:unknown[]=[])=>({parameters:[org,...parameters],[method]:operation(summary,status,true,write)});
export const openapi={
 openapi:"3.1.0",info:{title:"ReconcileOS API",version:"0.1.0",description:"Financial reconciliation API. Monetary amounts use signed decimal strings in minor units."},
 components:{securitySchemes:{sessionCookie:{type:"apiKey",in:"cookie",name:process.env.SESSION_COOKIE_NAME??"reconcileos.sid"}}},
 paths:{
 [base+"/health"]:{get:operation("Service health",200,false)},
 [base+"/auth/register"]:{post:operation("Register organization owner",201,false,true)},
 [base+"/auth/login"]:{post:operation("Create session",200,false,true)},
 [base+"/auth/logout"]:{post:operation("Revoke session",204)},
 [base+"/auth/me"]:{get:operation("Current user")},
 [orgPath("/context")]:orgItem("","get","Membership context"),
 [orgPath("/members")]:orgItem("","get","Organization members"),
 [orgPath("/ledger-accounts")]:{parameters:[org],get:{...operation("List ledger accounts"),parameters:page},post:operation("Create ledger account",201,true,true)},
 [orgPath("/ledger-transactions")]:{parameters:[org],get:{...operation("List ledger transactions"),parameters:[...page,{in:"query",name:"accountId",schema:{type:"string",format:"uuid"}}]},post:operation("Create ledger transaction",201,true,true)},
 [orgPath("/bank-accounts")]:{parameters:[org],get:operation("List bank accounts"),post:operation("Create bank account",201,true,true)},
 [orgPath("/bank-accounts/{bankAccountId}/statement-imports")]:orgItem("","post","Import bounded CSV statement",201,true,[param("bankAccountId")]),
 [orgPath("/statement-imports")]:orgItem("","get","List statement imports"),
 [orgPath("/statement-imports/{importId}/lines")]:orgItem("","get","List statement import lines",200,false,[param("importId")]),
 [orgPath("/reconciliation-runs")]:{parameters:[org],get:{...operation("Run history"),parameters:page},post:operation("Start reconciliation",201,true,true)},
 [orgPath("/reconciliation-runs/{runId}")]:orgItem("","get","Run details",200,false,[param("runId")]),
 [orgPath("/reconciliation-runs/{runId}/matches")]:orgItem("","get","Run matches",200,false,[param("runId"),...page]),
 [orgPath("/reconciliation-matches/manual")]:orgItem("","post","Manually match transactions",201,true),
 [orgPath("/reconciliation-exceptions")]:orgItem("","get","Exception list",200,false,[...page,{in:"query",name:"status",schema:{type:"string",enum:["OPEN","IN_REVIEW","RESOLVED","WAIVED"]}}]),
 [orgPath("/reconciliation-exceptions/{exceptionId}")]:orgItem("","get","Exception details",200,false,[param("exceptionId")]),
 [orgPath("/reconciliation-exceptions/{exceptionId}/decision")]:orgItem("","post","Approve or reject exception",200,true,[param("exceptionId")]),
 [orgPath("/reconciliation-unmatched-ledger")]:orgItem("","get","Pending ledger transactions",200,false,[...page,{in:"query",name:"accountId",schema:{type:"string",format:"uuid"}}]),
 [orgPath("/reconciliation-dashboard")]:orgItem("","get","Current reconciliation statistics")
 }};
